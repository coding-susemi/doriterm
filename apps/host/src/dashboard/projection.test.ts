import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ACTIVITY_EVENT_CAP,
  ACTIVITY_TAIL_BYTES,
  branchedSessionFixture,
  brokenAncestrySessionFixture,
  coordinationFixture,
  cyclicAncestrySessionFixture,
  dagSnapshotFixture,
  partialUtf8SessionFixture,
  TODO_SCENARIO_NAMES,
  TODO_SCENARIOS,
  WORKER_SECRET_SENTINEL,
  workerTreeFixture,
} from "../testing/omo-fixtures.ts";
import { produceOptInBinding } from "./binding.ts";
import { projectCollabBytes } from "./collab.ts";
import { projectDagCheckpoints } from "./dag.ts";
import {
  COALESCE_MS,
  createDashboardProjectionWatcher,
  type DashboardClock,
  projectDashboardSnapshot,
  RECONCILE_MS,
  resolveDashboardTarget,
  type TimerHandle,
} from "./projection.ts";
import { DashboardSourceError, OmOSourceRegistry } from "./sources.ts";
import { projectTodoBranch, readSessionBranch } from "./todo.ts";
import { projectWorkers } from "./workers.ts";

const cleanDirs: string[] = [];
const tempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (cleanDirs.length > 0) {
    const dir = cleanDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

class FakeClock implements DashboardClock {
  #now = 1_700_000_000_000;
  #nextId = 1;
  readonly #timeouts = new Map<number, { readonly at: number; readonly cb: () => void }>();
  readonly #intervals = new Map<number, { nextAt: number; readonly every: number; readonly cb: () => void }>();

  now(): number {
    return this.#now;
  }

  setTimeout(callback: () => void, ms: number): TimerHandle {
    const id = this.#nextId++;
    this.#timeouts.set(id, { at: this.#now + ms, cb: callback });
    return id as unknown as TimerHandle;
  }

  clearTimeout(handle: TimerHandle): void {
    this.#timeouts.delete(handle as unknown as number);
  }

  setInterval(callback: () => void, ms: number): TimerHandle {
    const id = this.#nextId++;
    this.#intervals.set(id, { nextAt: this.#now + ms, every: ms, cb: callback });
    return id as unknown as TimerHandle;
  }

  clearInterval(handle: TimerHandle): void {
    this.#intervals.delete(handle as unknown as number);
  }

  advanceBy(ms: number): void {
    const target = this.#now + ms;
    while (true) {
      let nextAt = Infinity;
      let nextKind: "timeout" | "interval" | undefined;
      let nextKey = -1;
      for (const [id, entry] of this.#timeouts) {
        if (entry.at <= target && entry.at < nextAt) {
          nextAt = entry.at;
          nextKind = "timeout";
          nextKey = id;
        }
      }
      for (const [id, entry] of this.#intervals) {
        if (entry.nextAt <= target && entry.nextAt < nextAt) {
          nextAt = entry.nextAt;
          nextKind = "interval";
          nextKey = id;
        }
      }
      if (nextKind === undefined) break;
      this.#now = nextAt;
      if (nextKind === "timeout") {
        const entry = this.#timeouts.get(nextKey);
        this.#timeouts.delete(nextKey);
        entry?.cb();
      } else {
        const entry = this.#intervals.get(nextKey);
        if (entry !== undefined) {
          entry.nextAt += entry.every;
          entry.cb();
        }
      }
    }
    this.#now = target;
  }
}

describe("Todo 8 bounded read-only host projections", () => {
  test("todo projection handles all Todo scenarios and isolates branched session A vs B", () => {
    for (const name of TODO_SCENARIO_NAMES) {
      const scenario = TODO_SCENARIOS[name];
      const projected = projectTodoBranch(scenario.branch);
      expect(projected.availability).toBe(scenario.expected.availability);
      expect(projected.phases).toEqual(scenario.expected.phases);
      expect(projected.ask).toEqual(scenario.expected.ask);
      expect(projected.sourceEntryId).toBe(scenario.expected.sourceEntryId);
      expect(projected.target?.content ?? null).toBe(scenario.expected.targetContent);
    }

    const branched = branchedSessionFixture("sess-branch-iso");
    const bytes = new TextEncoder().encode(branched.jsonl);
    const branchA = readSessionBranch(bytes, branched.leafA);
    const branchB = readSessionBranch(bytes, branched.leafB);
    expect(branchA.ok).toBe(true);
    expect(branchB.ok).toBe(true);

    const todoA = projectTodoBranch(branchA.branch);
    const todoB = projectTodoBranch(branchB.branch);
    expect(JSON.stringify(todoA)).toContain("A only");
    expect(JSON.stringify(todoA)).not.toContain("B only");
    expect(JSON.stringify(todoB)).toContain("B only");
    expect(JSON.stringify(todoB)).not.toContain("A only");
  });

  test("todo projection skips partial UTF-8 and malformed JSONL tail lines safely and isolates broken ancestry", () => {
    const partial = partialUtf8SessionFixture();
    const withBrokenTail = new Uint8Array([
      ...partial.bytes,
      ...new TextEncoder().encode('{"type":"custom","id":"bad-json"'),
      0x0a,
      ...new TextEncoder().encode('not-valid-json\n{"missing":"id"}\n'),
    ]);
    const branchRead = readSessionBranch(withBrokenTail, "entry-korean");
    expect(branchRead.ok).toBe(true);
    expect(branchRead.skippedMalformedLines).toBeGreaterThanOrEqual(2);
    const todo = projectTodoBranch(branchRead.branch, { skippedMalformedLines: branchRead.skippedMalformedLines });
    expect(todo.availability).toBe("current");
    expect(todo.phases[0]?.tasks[0]?.content).toBe(partial.expectedText);

    const cyclic = cyclicAncestrySessionFixture();
    const cyclicRead = readSessionBranch(new TextEncoder().encode(cyclic.jsonl), cyclic.entryId);
    expect(cyclicRead.ok).toBe(false);
    expect(cyclicRead.error).toContain("cycles");

    const broken = brokenAncestrySessionFixture();
    const brokenRead = readSessionBranch(new TextEncoder().encode(broken.jsonl), broken.entryId);
    expect(brokenRead.ok).toBe(false);
    expect(brokenRead.error).toContain("missing parent");
  });

  test("DAG projection isolates cyclic runs without hang while keeping valid schemaVersion 1 runs", () => {
    const dag = dagSnapshotFixture("sess-dag");
    const projected = projectDagCheckpoints(dag.checkpoints, dag.sessionId);
    expect(projected.skippedForeignRuns).toBe(1);
    expect(projected.skippedUnsupportedSchema).toBe(1);
    expect(projected.runs.map((run) => run.runId).toSorted()).toEqual([dag.cycleRunId, dag.validRunId].toSorted());

    const valid = projected.runs.find((run) => run.runId === dag.validRunId);
    const cyclic = projected.runs.find((run) => run.runId === dag.cycleRunId);
    expect(valid?.cycleIsolated).toBe(false);
    expect(valid?.layers.length).toBe(3);
    expect(cyclic?.cycleIsolated).toBe(true);
    expect(cyclic?.status).toBe("error");
    expect(cyclic?.layers).toEqual([]);
    expect(cyclic?.error).toContain("cycle isolated");
  });

  test("Workers DTO strictly allowlists fields, strips secret sentinels, and preserves terminal status", () => {
    const tree = workerTreeFixture();
    const projected = projectWorkers(tree.records, tree.rootSessionId);
    expect(projected.workers.map((worker) => worker.id).toSorted()).toEqual(
      [tree.childTaskId, tree.grandchildTaskId, tree.rootTaskId].toSorted(),
    );

    const serialized = JSON.stringify(projected);
    expect(serialized).not.toContain(WORKER_SECRET_SENTINEL);
    for (const forbidden of ["spawn_spec", "output", "final_response", "reasoning", "transcript"]) {
      expect(serialized).not.toContain(forbidden);
    }

    const child = projected.workers.find((worker) => worker.id === tree.childTaskId);
    const grandchild = projected.workers.find((worker) => worker.id === tree.grandchildTaskId);
    expect(child?.status).toBe("completed");
    expect(child?.completedAt).toBeDefined();
    expect(child?.progress).toBeUndefined();
    expect(grandchild?.status).toBe("failed");
    expect(grandchild?.completedAt).toBeDefined();
  });

  test("Collab projection caps 64 KiB tail / 200 events with limited:true and isolates branch + advisor", () => {
    const coord = coordinationFixture("sess-collab");
    const branchABytes = new TextEncoder().encode(coord.text);
    const projectedA = projectCollabBytes({
      activityBytes: branchABytes,
      scope: {
        sessionId: coord.sessionId,
        selectedLeafId: coord.leafA,
        branchEntryIds: coord.branchAEntryIds,
      },
    });
    expect(projectedA.limited).toBe(true);
    expect(JSON.stringify(projectedA.cards)).not.toContain("ask-b-");
    expect(JSON.stringify(projectedA.cards)).not.toContain("foreign session");
    expect(JSON.stringify(projectedA.cards)).not.toContain("session-less");
    expect(JSON.stringify(projectedA.cards)).not.toContain("unattributable");
    expect(JSON.stringify(projectedA.cards)).not.toContain("ask-orphan-reply");

    const lines250 =
      Array.from({ length: 250 }, (_, index) =>
        JSON.stringify({
          v: 1,
          ts: new Date(Date.UTC(2026, 0, 3, 0, 0, index)).toISOString(),
          kind: "notify",
          from: "omo-a",
          to: "root",
          summary: `event ${index}`,
          ok: true,
          session: coord.sessionId,
          entryId: "entry-a-todo",
          leafId: coord.leafA,
        }),
      ).join("\n") + "\n";

    const advisorJsonl =
      [
        JSON.stringify({
          at: "2026-01-03T00:01:00.000Z",
          event: "consult",
          job_id: "job-b",
          session: coord.sessionId,
          leafId: coord.leafB,
        }),
        JSON.stringify({
          at: "2026-01-03T00:02:00.000Z",
          event: "gate_blocked",
          job_id: "job-b",
          session: coord.sessionId,
          leafId: coord.leafB,
        }),
        JSON.stringify({
          at: "2026-01-03T00:03:00.000Z",
          event: "consult",
          job_id: "job-a",
          session: coord.sessionId,
          entryId: "entry-a-todo",
          leafId: coord.leafA,
        }),
        "not-valid-advisor-json",
      ].join("\n") + "\n";

    const capped = projectCollabBytes({
      activityBytes: new TextEncoder().encode(lines250),
      advisorBytes: new TextEncoder().encode(advisorJsonl),
      scope: {
        sessionId: coord.sessionId,
        selectedLeafId: coord.leafA,
        branchEntryIds: coord.branchAEntryIds,
        tailBytes: ACTIVITY_TAIL_BYTES,
        maxEvents: ACTIVITY_EVENT_CAP,
      },
    });
    expect(capped.limited).toBe(true);
    expect(capped.totalMatched).toBe(250);
    expect(capped.cards.length).toBe(ACTIVITY_EVENT_CAP);
    expect(capped.advisor).toEqual({
      state: "on",
      jobId: "job-a",
      consults: 1,
      stops: 0,
      lastAt: "2026-01-03T00:03:00.000Z",
      limited: false,
    });
  });

  test("projectDashboardSnapshot & shared watcher enforce K-2 containment, zero writes, 250ms coalesce, and 2s reconcile", () => {
    const omoRoot = tempDir("omo-proj-");
    const outsideDir = tempDir("omo-outside-");
    const hostStateDir = tempDir("host-state-");
    writeFileSync(join(outsideDir, "secret.json"), '{"leak":true}\n', "utf8");

    mkdirSync(join(omoRoot, "sessions"), { recursive: true });
    mkdirSync(join(omoRoot, "dag"), { recursive: true });
    mkdirSync(join(omoRoot, "workers"), { recursive: true });
    mkdirSync(join(omoRoot, "coord"), { recursive: true });

    const branched = branchedSessionFixture("sess-watch");
    writeFileSync(join(omoRoot, "sessions", "main.jsonl"), branched.jsonl, "utf8");
    const dag = dagSnapshotFixture("sess-watch");
    for (const [idx, cp] of dag.checkpoints.entries()) {
      writeFileSync(join(omoRoot, "dag", `cp-${idx}.json`), JSON.stringify(cp), "utf8");
    }
    const workers = workerTreeFixture();
    const scopedWorkers = workers.records.map((rec) =>
      rec.parent_session_id === workers.rootSessionId
        ? Object.assign({}, rec, { parent_session_id: "sess-watch" })
        : rec,
    );
    for (const [idx, rec] of scopedWorkers.entries()) {
      writeFileSync(join(omoRoot, "workers", `w-${idx}.json`), JSON.stringify(rec), "utf8");
    }
    const coord = coordinationFixture("sess-watch");
    writeFileSync(join(omoRoot, "coord", "coordination-activity.jsonl"), coord.text, "utf8");

    const registry = new OmOSourceRegistry({ stateDir: hostStateDir });
    registry.register({ id: "omo-1", rootDir: omoRoot });

    const binding = produceOptInBinding(registry, {
      optIn: true,
      sourceId: "omo-1",
      sessionRelPath: "sessions/main.jsonl",
      selectedLeafId: branched.leafA,
      coreId: "core-1",
      terminalId: "term-1",
      hostStateDir,
    });
    expect(binding.ok).toBe(true);

    symlinkSync(outsideDir, join(omoRoot, "escape-link"), process.platform === "win32" ? "junction" : "dir");
    expect(() =>
      projectDashboardSnapshot({
        registry,
        sourceId: "omo-1",
        sessionRelPath: "escape-link/secret.json",
        selectedLeafId: branched.leafA,
      }),
    ).toThrow(DashboardSourceError);

    const beforeTree = readdirSync(omoRoot, { recursive: true });
    const fakeClock = new FakeClock();
    const dirTriggers = new Map<string, () => void>();
    const emissions: number[] = [];

    const watcher = createDashboardProjectionWatcher({
      target: {
        registry,
        sourceId: "omo-1",
        sessionRelPath: "sessions/main.jsonl",
        selectedLeafId: branched.leafA,
        dagDirRelPath: "dag",
        workersDirRelPath: "workers",
        collabRelPath: "coord/coordination-activity.jsonl",
      },
      clock: fakeClock,
      watchDir: (dir, onChange) => {
        dirTriggers.set(dir, onChange);
        return { close: () => dirTriggers.delete(dir) };
      },
      onSnapshot: (snap) => emissions.push(snap.revision),
    });

    const initial = watcher.start();
    expect(initial.sessionId).toBe("sess-watch");
    expect(initial.todo.availability).toBe("current");
    expect(JSON.stringify(initial.todo)).toContain("A only");
    expect(JSON.stringify(initial.todo)).not.toContain("B only");
    expect(JSON.stringify(initial.workers)).not.toContain(WORKER_SECRET_SENTINEL);
    expect(watcher.stats().watcherCount).toBe(4);

    writeFileSync(
      join(omoRoot, "coord", "coordination-activity.jsonl"),
      `${coord.text}${JSON.stringify({
        v: 1,
        ts: "2026-01-03T04:00:00.000Z",
        kind: "notify",
        from: "omo-a",
        to: "root",
        summary: "coalesced event on A",
        ok: true,
        session: "sess-watch",
        entryId: "entry-a-leaf",
        leafId: branched.leafA,
      })}\n`,
      "utf8",
    );
    const coordTrigger = [...dirTriggers.entries()].find(([dir]) => dir.endsWith("coord"))?.[1];
    expect(coordTrigger).toBeDefined();
    for (let i = 0; i < 5; i += 1) {
      fakeClock.advanceBy(20);
      coordTrigger?.();
    }
    expect(emissions.length).toBe(0);
    fakeClock.advanceBy(COALESCE_MS - 1);
    expect(emissions.length).toBe(0);
    fakeClock.advanceBy(1);
    expect(watcher.stats().coalesceTriggers).toBe(5);
    expect(watcher.stats().refreshCount).toBe(2);
    expect(emissions.length).toBe(1);
    expect(JSON.stringify(watcher.snapshot().collab.cards)).toContain("coalesced event on A");

    writeFileSync(
      join(omoRoot, "coord", "coordination-activity.jsonl"),
      `${coord.text}${JSON.stringify({
        v: 1,
        ts: "2026-01-03T05:00:00.000Z",
        kind: "notify",
        from: "omo-a",
        to: "root",
        summary: "reconciled event on A",
        ok: true,
        session: "sess-watch",
        entryId: "entry-a-leaf",
        leafId: branched.leafA,
      })}\n`,
      "utf8",
    );
    fakeClock.advanceBy(RECONCILE_MS);
    expect(watcher.stats().reconcileTicks).toBeGreaterThanOrEqual(1);
    expect(emissions.length).toBe(2);
    expect(JSON.stringify(watcher.snapshot().collab.cards)).toContain("reconciled event on A");

    watcher.stop();
    expect(watcher.stats().watcherCount).toBe(0);
    expect(dirTriggers.size).toBe(0);
    expect(readdirSync(omoRoot, { recursive: true })).toEqual(beforeTree);
  });

  test("resolveDashboardTarget resolves sessionId + selectedLeafId=latest inside registered root and rejects K-2 symlink escapes", () => {
    const parent = tempDir("omo-resolve-");
    const omoRoot = join(parent, "omo-root");
    const outside = join(parent, "outside");
    mkdirSync(join(omoRoot, "sessions", "--proj--"), { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, "2026-12-14_ses-evil.jsonl"), '{"type":"session","id":"ses-evil"}\n', "utf8");
    symlinkSync(
      outside,
      join(omoRoot, "sessions", "evil-link"),
      process.platform === "win32" ? "junction" : "dir",
    );

    const sessionFile = join(omoRoot, "sessions", "--proj--", "2026-12-14_ses-live-1.jsonl");
    writeFileSync(
      sessionFile,
      [
        JSON.stringify({ type: "session", version: 3, id: "ses-live-1" }),
        JSON.stringify({
          type: "custom",
          id: "e1",
          parentId: null,
          customType: "senpi.todo-state",
          data: { schema: "v2", phases: [{ name: "P1", tasks: [{ content: "Live task", status: "in_progress" }] }] },
        }),
      ].join("\n") + "\n",
      "utf8",
    );

    const registry = new OmOSourceRegistry();
    registry.register({ id: "omo", rootDir: omoRoot });

    const target = resolveDashboardTarget(registry, { sourceId: "omo", sessionId: "ses-live-1" });
    expect(target.sessionRelPath).toBe("sessions/--proj--/2026-12-14_ses-live-1.jsonl");
    expect(target.selectedLeafId).toBe("latest");

    const snap = projectDashboardSnapshot(target);
    expect(snap.sessionId).toBe("ses-live-1");
    expect(snap.todo.target?.content).toBe("Live task");

    expect(() => resolveDashboardTarget(registry, { sourceId: "omo", sessionId: "ses-evil" })).toThrow(
      DashboardSourceError,
    );
  });

  test("createDashboardProjectionWatcher watches root-level coordination-activity.jsonl without INVALID_PATH", () => {
    const omoRoot = tempDir("omo-root-collab-");
    mkdirSync(join(omoRoot, "sessions"), { recursive: true });
    writeFileSync(
      join(omoRoot, "sessions", "2026-12-15_ses-root.jsonl"),
      [
        JSON.stringify({ type: "session", version: 3, id: "ses-root" }),
        JSON.stringify({ type: "custom", id: "e1", parentId: null, customType: "senpi.todo-state", data: { schema: "v2", phases: [] } }),
      ].join("\n") + "\n",
      "utf8",
    );
    writeFileSync(
      join(omoRoot, "coordination-activity.jsonl"),
      JSON.stringify({
        v: 1,
        id: "c1",
        kind: "ask",
        ts: "2026-12-15T00:00:00.000Z",
        from: "worker-1",
        to: null,
        session: "ses-root",
        entryId: "e1",
        leafId: "e1",
        summary: "root collab",
        ok: true,
      }) + "\n",
      "utf8",
    );

    const registry = new OmOSourceRegistry();
    registry.register({ id: "omo", rootDir: omoRoot });
    const target = resolveDashboardTarget(registry, { sourceId: "omo", sessionId: "ses-root" });
    expect(target.collabRelPath).toBe("coordination-activity.jsonl");

    const watchedDirs: string[] = [];
    const watcher = createDashboardProjectionWatcher({
      target,
      watchDir: (dir) => {
        watchedDirs.push(dir);
        return { close: () => {} };
      },
    });
    const snap = watcher.start();
    watcher.stop();
    expect(snap.collab.cards.length).toBe(1);
    expect(watchedDirs.length).toBeGreaterThanOrEqual(2);
  });
});
