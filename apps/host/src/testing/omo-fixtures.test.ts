import { describe, expect, test } from "bun:test";
import {
  ACTIVITY_EVENT_CAP,
  ACTIVITY_TAIL_BYTES,
  activityForLeaf,
  ancestryOf,
  bindingContext,
  bindingFixture,
  branchedSessionFixture,
  brokenAncestrySessionFixture,
  classifyBinding,
  coordinationFixture,
  cyclicAncestrySessionFixture,
  dagSnapshotFixture,
  joinActivity,
  OmoFixtureError,
  partialUtf8SessionFixture,
  readActivityJsonl,
  readSessionJsonl,
  tailActivity,
  TODO_SCENARIOS,
  TODO_SCENARIO_NAMES,
  type ActivityEvent,
  type DagCheckpoint,
  type DagNode,
  type SessionEntry,
  type TodoAsk,
  type TodoPhase,
  type TodoStatus,
  type WorkerTaskRecord,
  WORKER_SECRET_SENTINEL,
  workerTreeFixture,
} from "./omo-fixtures.ts";

const encoder = new TextEncoder();

describe("session JSONL", () => {
  test("A and B share one session and their own root-to-leaf ancestry is isolated", () => {
    const fixture = branchedSessionFixture();
    const parsed = readSessionJsonl(fixture.jsonl);
    expect(parsed.sessionId).toBe(fixture.sessionId);
    expect(parsed.leaves).toEqual([fixture.leafA, fixture.leafB]);
    expect(parsed.header.type).toBe("session");

    const a = fixture.branchA.map((entry) => entry.id);
    const b = fixture.branchB.map((entry) => entry.id);
    expect(a).toEqual(["entry-root", "entry-user", "entry-fork", "entry-a-assistant", "entry-a-todo", "entry-a-leaf"]);
    expect(b).toEqual(["entry-root", "entry-user", "entry-fork", "entry-b-assistant", "entry-b-todo", "entry-b-leaf"]);
    expect(a.filter((id) => b.includes(id))).toEqual([...fixture.sharedEntryIds]);
    expect(a).not.toContain("entry-b-todo");
    expect(b).not.toContain("entry-a-todo");

    const aTodo = fixture.branchA.find((entry) => entry.id === "entry-a-todo");
    const bTodo = fixture.branchB.find((entry) => entry.id === "entry-b-todo");
    expect(JSON.stringify(aTodo)).toContain("A only");
    expect(JSON.stringify(bTodo)).toContain("B only");
    expect(JSON.stringify(aTodo)).not.toContain("B only");
  });

  test("broken JSONL ancestry is rejected cleanly with the offending entry id", () => {
    const broken = brokenAncestrySessionFixture();
    let thrown: unknown;
    try {
      readSessionJsonl(broken.jsonl, "broken.jsonl");
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(OmoFixtureError);
    expect((thrown as OmoFixtureError).entryId).toBe(broken.entryId);
    expect((thrown as OmoFixtureError).message).toContain("entry-missing");
    expect((thrown as OmoFixtureError).path).toBe("broken.jsonl");

    const cyclic = cyclicAncestrySessionFixture();
    expect(() => readSessionJsonl(cyclic.jsonl, "cycle.jsonl")).toThrow(OmoFixtureError);
    try {
      readSessionJsonl(cyclic.jsonl, "cycle.jsonl");
    } catch (error) {
      expect((error as OmoFixtureError).entryId).toBe(cyclic.entryId);
      expect((error as OmoFixtureError).message).toContain("cycles");
    }
  });

  test("a partial UTF-8 JSONL tail is dropped while complete Korean lines parse", () => {
    const fixture = partialUtf8SessionFixture();
    const parsed = readSessionJsonl(fixture.bytes, "partial.jsonl");
    expect(parsed.entries).toHaveLength(fixture.completeEntries);
    expect(parsed.entries.some((entry) => entry.id === fixture.droppedEntryId)).toBe(false);
    expect(JSON.stringify(parsed.entries)).toContain(fixture.expectedText);
    expect(parsed.leaves).toEqual(["entry-korean"]);
  });

  test("a complete line with invalid UTF-8 still rejects the file", () => {
    const prefix = encoder.encode('{"type":"session","version":1,"id":"bad-utf8"}\n');
    const bad = new Uint8Array(prefix.length + 2);
    bad.set(prefix, 0);
    bad[prefix.length] = 0xff;
    bad[prefix.length + 1] = 0x0a;
    expect(() => readSessionJsonl(bad, "bad-utf8.jsonl")).toThrow(/UTF-8/);
  });
});

interface TodoProjection {
  readonly availability: "waiting" | "empty" | "current";
  readonly phases: readonly TodoPhase[];
  readonly ask: TodoAsk | null;
  readonly sourceEntryId: string | null;
  readonly targetContent: string | null;
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const statuses = new Set<TodoStatus>(["pending", "in_progress", "completed", "abandoned"]);

interface RawMessage {
  readonly role?: unknown;
  readonly toolName?: unknown;
  readonly isError?: unknown;
  readonly details?: unknown;
}

interface RawTodoPayload {
  readonly schema?: unknown;
  readonly phases?: unknown;
  readonly todos?: unknown;
  readonly ask?: unknown;
}

interface RawPhase {
  readonly name?: unknown;
  readonly tasks?: unknown;
}

interface RawTask {
  readonly content?: unknown;
  readonly status?: unknown;
}

interface RawAsk {
  readonly entryId?: unknown;
  readonly text?: unknown;
  readonly capturedAt?: unknown;
}

/**
 * The native-todo rule under test (native-todo.mjs): the latest eligible payload replaces phases and ask, failed tool
 * results are never eligible, cancellations are abandoned, and an empty phases array is still an explicit state.
 */
function projectTodo(branch: readonly SessionEntry[]): TodoProjection {
  let phases: readonly TodoPhase[] = [];
  let ask: TodoAsk | null = null;
  let sourceEntryId: string | null = null;
  let found = false;
  for (const entry of branch) {
    let payload: unknown;
    if (entry.type === "custom" && entry.customType === "senpi.todo-state") {
      payload = entry.data;
    } else if (entry.type === "message") {
      const message = isRecord(entry.message) ? (entry.message as RawMessage) : undefined;
      if (
        message?.role !== "toolResult" ||
        (message.toolName !== "todo" && message.toolName !== "todowrite") ||
        message.isError === true
      ) {
        continue;
      }
      payload = message.details;
    } else {
      continue;
    }
    if (!isRecord(payload)) continue;
    const raw = payload as RawTodoPayload;
    const phased = raw.schema === "v2" || Array.isArray(raw.phases);
    const source = phased ? raw.phases : Array.isArray(raw.todos) ? [{ name: "Tasks", tasks: raw.todos }] : undefined;
    if (!Array.isArray(source)) continue;
    const nextPhases: TodoPhase[] = [];
    let valid = true;
    for (const value of source) {
      const phase = isRecord(value) ? (value as RawPhase) : undefined;
      if (phase === undefined || typeof phase.name !== "string" || !Array.isArray(phase.tasks)) {
        valid = false;
        break;
      }
      const tasks = [];
      for (const valueTask of phase.tasks) {
        const task = isRecord(valueTask) ? (valueTask as RawTask) : undefined;
        if (task === undefined || typeof task.content !== "string") {
          valid = false;
          break;
        }
        const status: TodoStatus | undefined =
          task.status === "cancelled"
            ? "abandoned"
            : typeof task.status === "string" && statuses.has(task.status as TodoStatus)
              ? (task.status as TodoStatus)
              : phased
                ? undefined
                : "pending";
        if (status === undefined) {
          valid = false;
          break;
        }
        tasks.push({ content: task.content, status });
      }
      if (!valid) break;
      nextPhases.push({ name: phase.name, tasks });
    }
    if (!valid) continue;
    const rawAsk = isRecord(raw.ask) ? (raw.ask as RawAsk) : undefined;
    const nextAsk =
      rawAsk !== undefined &&
      typeof rawAsk.entryId === "string" &&
      typeof rawAsk.text === "string" &&
      typeof rawAsk.capturedAt === "number"
        ? { entryId: rawAsk.entryId, text: rawAsk.text, capturedAt: rawAsk.capturedAt }
        : null;
    phases = nextPhases;
    ask = nextAsk;
    sourceEntryId = entry.id;
    found = true;
  }
  const flat = phases.flatMap((phase) => phase.tasks);
  const target = flat.find((task) => task.status === "in_progress") ?? flat.find((task) => task.status === "pending");
  return {
    availability: !found ? "waiting" : flat.length === 0 ? "empty" : "current",
    phases,
    ask,
    sourceEntryId,
    targetContent: target?.content ?? null,
  };
}

describe("Todo scenarios", () => {
  test("waiting, empty, current, failed-result and cleared branches project as documented", () => {
    for (const name of TODO_SCENARIO_NAMES) {
      const scenario = TODO_SCENARIOS[name];
      const leaf = scenario.branch.at(-1);
      expect(leaf).toBeDefined();
      const branch = ancestryOf(scenario.branch, leaf?.id ?? "");
      expect(projectTodo(branch)).toEqual(scenario.expected);
    }
  });

  test("failed tool results never replace a valid payload and [] clears phases and ask", () => {
    const failed = TODO_SCENARIOS["failed-only"];
    expect(failed.branch.some((entry) => entry.id === "entry-failed-todo")).toBe(true);
    const failedProjection = projectTodo(ancestryOf(failed.branch, "entry-failed-tip"));
    expect(failedProjection.sourceEntryId).toBe("entry-valid-todo");
    expect(failedProjection.targetContent).toBe("in progress now");
    expect(JSON.stringify(failedProjection)).not.toContain("FAILED RESULT MUST NOT WIN");

    const cleared = TODO_SCENARIOS.cleared;
    const clearedProjection = projectTodo(ancestryOf(cleared.branch, "entry-cleared-tip"));
    expect(clearedProjection).toEqual({
      availability: "empty",
      phases: [],
      ask: null,
      sourceEntryId: "entry-clear",
      targetContent: null,
    });
  });
});

function layers(run: DagCheckpoint): readonly (readonly DagNode[])[] {
  const remaining = new Set(run.nodes.map((node) => node.id));
  const done = new Set<string>();
  const rows: (readonly DagNode[])[] = [];
  while (remaining.size > 0) {
    const row = run.nodes.filter(
      (node) => remaining.has(node.id) && run.edges.every((edge) => edge.to !== node.id || done.has(edge.from)),
    );
    if (row.length === 0) throw new Error(`cycle in ${run.runId}`);
    rows.push(row);
    for (const node of row) {
      remaining.delete(node.id);
      done.add(node.id);
    }
  }
  return rows;
}

describe("DAG snapshots", () => {
  test("schemaVersion 1 runs layer, while a cyclic run is isolated from the valid run", () => {
    const fixture = dagSnapshotFixture();
    const visible = fixture.checkpoints.filter(
      (checkpoint) => checkpoint.schemaVersion === 1 && checkpoint.parentSessionId === fixture.sessionId,
    );
    expect(visible.map((run) => run.runId)).toEqual([fixture.validRunId, fixture.cycleRunId]);
    const isolated: string[] = [];
    const runs = [];
    for (const run of visible) {
      try {
        runs.push({ run, rows: layers(run) });
      } catch (error) {
        isolated.push((error as Error).message);
      }
    }
    expect(runs).toHaveLength(1);
    expect(runs[0]?.run.runId).toBe(fixture.validRunId);
    expect(runs[0]?.rows.map((row) => row.map((node) => node.id))).toEqual([["plan"], ["build"], ["test"]]);
    expect(isolated).toEqual([`cycle in ${fixture.cycleRunId}`]);
    expect(fixture.checkpoints.some((run) => run.runId === fixture.foreignRunId)).toBe(true);
    expect(fixture.checkpoints.some((run) => run.runId === fixture.wrongVersionRunId && run.schemaVersion === 2)).toBe(
      true,
    );
  });
});

const allowlistedWorker = (record: WorkerTaskRecord) => ({
  id: record.task_id,
  description: record.description,
  agent: record.agent_type,
  status: record.status,
  ...(record.parent_task_id === undefined ? {} : { parentTaskId: record.parent_task_id }),
  ...(record.child_session_id === undefined ? {} : { childSessionId: record.child_session_id }),
});

describe("worker tree", () => {
  test("nested workers project through an allowlist and never expose the spawn_spec sentinel", () => {
    const fixture = workerTreeFixture();
    expect(fixture.records).toHaveLength(3);
    const raw = JSON.stringify(fixture.records);
    expect(raw).toContain(WORKER_SECRET_SENTINEL);
    expect(raw).toContain("spawn_spec");
    expect(raw).toContain("transcript");

    const projected = fixture.records.map(allowlistedWorker).toSorted((left, right) => left.id.localeCompare(right.id));
    expect(projected.map((worker) => worker.id)).toEqual([
      fixture.childTaskId,
      fixture.grandchildTaskId,
      fixture.rootTaskId,
    ]);
    const serialized = JSON.stringify(projected);
    expect(serialized).not.toContain(WORKER_SECRET_SENTINEL);
    expect(serialized).not.toContain("spawn_spec");
    expect(serialized).not.toContain("transcript");
    expect(projected.find((worker) => worker.id === fixture.rootTaskId)?.childSessionId).toBe(fixture.childSessionId);
    expect(projected.find((worker) => worker.id === fixture.childTaskId)?.parentTaskId).toBe(fixture.rootTaskId);
    expect(projected.find((worker) => worker.id === fixture.childTaskId)?.childSessionId).toBe(
      fixture.grandchildSessionId,
    );
    expect(projected.find((worker) => worker.id === fixture.grandchildTaskId)?.status).toBe("failed");
  });
});

describe("coordination activity", () => {
  const fixture = coordinationFixture();
  const scopeA = {
    sessionId: fixture.sessionId,
    leafId: fixture.leafA,
    entryIds: fixture.branchAEntryIds,
  };
  const scopeB = {
    sessionId: fixture.sessionId,
    leafId: fixture.leafB,
    entryIds: fixture.branchBEntryIds,
  };

  test("the fixture carries more than 200 events and more than 64 KiB of JSONL", () => {
    expect(fixture.events.length).toBeGreaterThan(200);
    expect(encoder.encode(fixture.text).length).toBeGreaterThan(ACTIVITY_TAIL_BYTES);
    expect(readActivityJsonl(fixture.text)).toHaveLength(fixture.events.length);
  });

  test("the 64 KiB tail keeps only complete lines and caps at 200 events", () => {
    const tail = tailActivity(fixture.text);
    expect(tail).toHaveLength(ACTIVITY_EVENT_CAP);
    const timestamps = tail.map((event) => Date.parse(event.ts));
    expect(timestamps.every((value) => Number.isFinite(value))).toBe(true);
    expect(timestamps.every((value, index) => index === 0 || value > (timestamps[index - 1] ?? 0))).toBe(true);

    const small = tailActivity(fixture.text, { bytes: 2_000, max: 5 });
    expect(small.length).toBeLessThanOrEqual(5);
    expect(small.every((event) => Number.isFinite(Date.parse(event.ts)))).toBe(true);

    // With the cap lifted, the 64 KiB window is what bounds the read: fewer events than the file holds.
    const byteBounded = tailActivity(fixture.text, { max: 10_000 });
    expect(byteBounded.length).toBeLessThan(fixture.events.length);
    expect(byteBounded.length).toBeGreaterThan(0);
  });

  test("leaf A keeps only its own branch, drops sibling and unattributable events, and joins asks", () => {
    const cards = activityForLeaf(fixture.events, scopeA);
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.every((card) => card.entryId === "entry-a-todo" || card.entryId === fixture.leafA)).toBe(true);
    expect(cards.some((card) => card.entryId === "entry-b-todo")).toBe(false);
    expect(cards.some((card) => card.id === "ask-unattributed")).toBe(false);
    expect(cards.some((card) => card.id === "no-session")).toBe(false);
    expect(cards.some((card) => card.id === "ask-orphan-reply")).toBe(false);
    const first = cards.find((card) => card.id === "ask-a-0");
    expect(first).toBeDefined();
    expect(first?.reply).not.toBeNull();
    expect(first?.reply?.latencyMs).toBe(10);
    expect(first?.summary).toContain("[ulwbrain]");
  });

  test("leaf B never sees leaf A's asks, and the join omits a reply whose ask was filtered", () => {
    const cards = activityForLeaf(fixture.events, scopeB);
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.every((card) => card.entryId === "entry-b-todo" || card.entryId === fixture.leafB)).toBe(true);
    expect(cards.some((card) => card.id?.startsWith("ask-a-"))).toBe(false);

    const siblingAsk = fixture.events.find((event) => event.id === "ask-b-0" && event.phase === "ask");
    expect(siblingAsk).toBeDefined();
    const reply = fixture.events.find((event) => event.id === "ask-b-0" && event.phase === "reply");
    expect(reply).toBeDefined();
    const joined = joinActivity([reply as ActivityEvent]);
    expect(joined).toEqual([]);
  });
});

describe("bindings", () => {
  test("live, missing, stale and expired sidecars degrade with a terminal address only when live", () => {
    const expected = {
      live: {
        state: "live",
        usable: true,
        reason: "live",
        terminalAddress: { coreId: "fixture-core", address: "t7" },
      },
      missing: { state: "missing", usable: false, reason: "no-binding" },
      stale: { state: "stale", usable: false, reason: "leaf-mismatch" },
      expired: { state: "expired", usable: false, reason: "expired" },
    } as const;
    for (const state of ["live", "missing", "stale", "expired"] as const) {
      const fixture = bindingFixture(state);
      expect(classifyBinding(fixture.binding, fixture.context)).toEqual(expected[state]);
      expect(fixture.expected).toEqual(expected[state]);
      if (state === "live") {
        expect(fixture.binding?.hcTerminalAddress.address).toBe("t7");
      } else {
        expect("terminalAddress" in expected[state]).toBe(false);
      }
    }
  });

  test("a lagging producer epoch and a foreign session are stale, not live", () => {
    const context = bindingContext();
    const live = bindingFixture("live").binding;
    expect(live).not.toBeNull();
    if (live === null) return;
    expect(classifyBinding({ ...live, producerEpoch: 1 }, context)).toMatchObject({
      state: "stale",
      usable: false,
      reason: "stale-epoch",
    });
    expect(classifyBinding({ ...live, sessionId: "another-session" }, context)).toMatchObject({
      state: "stale",
      usable: false,
      reason: "session-mismatch",
    });
  });

  test("fixture inputs never carry a worker secret sentinel", () => {
    expect(JSON.stringify(bindingFixture("live"))).not.toContain(WORKER_SECRET_SENTINEL);
    expect(coordinationFixture().text).not.toContain(WORKER_SECRET_SENTINEL);
  });
});
