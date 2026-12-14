import { base64urlEncode, CloseCode, closeCodeOf, generateX25519, takesEarly } from "@doriface/crypto";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DashboardClock, TimerHandle } from "../dashboard/projection.ts";
import { OmOSourceRegistry } from "../dashboard/sources.ts";
import { encodeDashboardLine, parseDashboardHostLine, serveDashboardStream } from "../dashboard/stream.ts";
import type { DashboardLink } from "../dashboard/stream-codec.ts";
import type { WorkerDto } from "../dashboard/workers.ts";
import { branchedSessionFixture, WORKER_SECRET_SENTINEL, workerTreeFixture } from "../testing/omo-fixtures.ts";
import { CLIENT, dial, gatewayOn } from "../testing/gateway-harness.ts";
import { removeSides, side } from "../testing/join-harness.ts";
import { machine } from "../testing/mesh-history.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const tempDirs: string[] = [];

const makeTempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  removeSides();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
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

function createOmoDashboardFixture() {
  const omoRoot = makeTempDir("omo-dash-e2ee-");
  mkdirSync(join(omoRoot, "sessions"), { recursive: true });
  mkdirSync(join(omoRoot, "workers"), { recursive: true });
  const branched = branchedSessionFixture("sess-dash-stream");
  writeFileSync(join(omoRoot, "sessions", "main.jsonl"), branched.jsonl, "utf8");
  const wt = workerTreeFixture();
  for (const [idx, rec] of wt.records.entries()) {
    const scoped =
      rec.parent_session_id === wt.rootSessionId
        ? Object.assign({}, rec, { parent_session_id: "sess-dash-stream" })
        : rec;
    writeFileSync(join(omoRoot, "workers", `w-${idx}.json`), JSON.stringify(scoped), "utf8");
  }
  const registry = new OmOSourceRegistry();
  registry.register({ id: "omo-1", rootDir: omoRoot });
  return { omoRoot, registry, branched };
}

class LineCollector {
  #buf = "";
  readonly #lines: string[] = [];
  readonly #waiters: (() => void)[] = [];

  push(bytes: Uint8Array): void {
    this.#buf += decoder.decode(bytes);
    let idx = this.#buf.indexOf("\n");
    while (idx !== -1) {
      const line = this.#buf.slice(0, idx).replace(/\r$/u, "");
      this.#buf = this.#buf.slice(idx + 1);
      if (line !== "") this.#lines.push(line);
      idx = this.#buf.indexOf("\n");
    }
    while (this.#lines.length > 0 && this.#waiters.length > 0) {
      this.#waiters.shift()?.();
    }
  }

  async nextLine(): Promise<string> {
    if (this.#lines.length === 0) {
      await new Promise<void>((resolve) => this.#waiters.push(resolve));
    }
    const next = this.#lines.shift();
    if (next === undefined) throw new Error("expected line");
    return next;
  }

  count(): number {
    return this.#lines.length;
  }
}

describe("Todo 9 Noise dashboard stream and per-chunk revocation guards", () => {
  test("admits human device on stream:'dashboard', dispatches before hc, and streams snapshot(seq=1) -> update(baseSeq=1,seq=2)", async () => {
    expect(takesEarly("dashboard")).toBe(false);
    const { omoRoot, registry, branched } = createOmoDashboardFixture();
    const { dir, m: founder } = side("alpha");
    const member = machine("beta");
    let triggerWatch: (() => void) | undefined;
    const clock = new FakeClock();

    const setup = gatewayOn(founder, member, {
      dir,
      dashboard: (link) =>
        serveDashboardStream(link, {
          registry,
          clock,
          coalesceMs: 250,
          reconcileMs: 2_000,
          watchDir: (_dir, onChange) => {
            triggerWatch = onChange;
            return { close: () => {} };
          },
        }),
    });

    const deviceKey = generateX25519();
    setup.devices.add(deviceKey.publicKey, "desktop-ui");
    const conn = await dial(setup, { ...deviceKey, publicKey: deviceKey.publicKey }, founder, undefined, "dashboard");
    const collector = new LineCollector();
    conn.client.onData((bytes) => collector.push(bytes));

    expect(setup.opened()).toBe(0);

    conn.send(
      encodeDashboardLine({
        t: "subscribe",
        sourceId: "omo-1",
        sessionRelPath: "sessions/main.jsonl",
        selectedLeafId: branched.leafA,
        workersDirRelPath: "workers",
      }),
    );

    const snapFrame = parseDashboardHostLine(await collector.nextLine());
    expect(snapFrame.t).toBe("snapshot");
    if (snapFrame.t === "snapshot") {
      expect(snapFrame.epoch).toBe(1);
      expect(snapFrame.seq).toBe(1);
      expect(snapFrame.snapshot.sessionId).toBe("sess-dash-stream");
      expect(snapFrame.snapshot.todo.target?.content).toBe("A only");
      const rawSnap = JSON.stringify(snapFrame);
      expect(rawSnap).not.toContain("B only");
      expect(rawSnap).not.toContain(WORKER_SECRET_SENTINEL);
      expect(rawSnap).not.toContain("spawn_spec");
    }

    writeFileSync(
      join(omoRoot, "workers", "w-new.json"),
      JSON.stringify({
        task_id: "st_fixture_added",
        parent_session_id: "sess-dash-stream",
        description: "live added worker",
        agent_type: "quick",
        status: "running",
      }),
      "utf8",
    );
    triggerWatch?.();
    clock.advanceBy(250);

    const updateFrame = parseDashboardHostLine(await collector.nextLine());
    expect(updateFrame.t).toBe("update");
    if (updateFrame.t === "update") {
      expect(updateFrame.epoch).toBe(1);
      expect(updateFrame.baseSeq).toBe(1);
      expect(updateFrame.seq).toBe(2);
      expect(updateFrame.snapshot.workers.workers.some((worker: WorkerDto) => worker.id === "st_fixture_added")).toBe(
        true,
      );
    }

    conn.send(encodeDashboardLine({ t: "ping", id: 7 }));
    expect(parseDashboardHostLine(await collector.nextLine())).toEqual({ t: "pong", id: 7 });

    conn.send(encodeDashboardLine({ t: "unsubscribe" }));
    conn.client.close();
    await conn.closed;
  });

  test("rejects malformed line on stream:'dashboard' with 4400 and rejects non-human mesh member peer", async () => {
    const { registry } = createOmoDashboardFixture();
    const { dir, m: founder } = side("alpha");
    const member = machine("beta");
    let servedCalls = 0;

    const setup = gatewayOn(founder, member, {
      dir,
      dashboard: (link) => {
        servedCalls += 1;
        serveDashboardStream(link, { registry });
      },
    });

    const deviceKey = generateX25519();
    setup.devices.add(deviceKey.publicKey, "phone");
    const conn = await dial(setup, { ...deviceKey, publicKey: deviceKey.publicKey }, founder, undefined, "dashboard");
    conn.send("not-json-line\n");
    await conn.closed;
    expect(servedCalls).toBe(1);

    await expect(
      dial(setup, member.identity.noise, founder, undefined, "dashboard").catch((err: unknown) => {
        throw new Error(String(closeCodeOf(err instanceof Error ? err : undefined)));
      }),
    ).rejects.toThrow(String(CloseCode.UnknownDevice));
    expect(servedCalls).toBe(1);
  });

  test("revoked key closes 4401 on incoming request and before next outgoing frame with zero leaked DTO bytes", async () => {
    const { omoRoot, registry, branched } = createOmoDashboardFixture();
    const { dir, m: founder } = side("alpha");
    const member = machine("beta");
    let triggerWatch: (() => void) | undefined;
    const clock = new FakeClock();

    const setup = gatewayOn(founder, member, {
      dir,
      dashboard: (link) =>
        serveDashboardStream(link, {
          registry,
          clock,
          coalesceMs: 10,
          reconcileMs: 60_000,
          watchDir: (_dir, onChange) => {
            triggerWatch = onChange;
            return { close: () => {} };
          },
        }),
    });

    const devA = generateX25519();
    setup.devices.add(devA.publicKey, "dev-a");
    const connA = await dial(setup, { ...devA, publicKey: devA.publicKey }, founder, undefined, "dashboard");
    const colA = new LineCollector();
    connA.client.onData((b) => colA.push(b));
    connA.send(
      encodeDashboardLine({
        t: "subscribe",
        sourceId: "omo-1",
        sessionRelPath: "sessions/main.jsonl",
        selectedLeafId: branched.leafA,
      }),
    );
    expect(parseDashboardHostLine(await colA.nextLine()).t).toBe("snapshot");

    setup.devices.revoke(base64urlEncode(devA.publicKey));
    connA.send(encodeDashboardLine({ t: "ping", id: "after-revoke" }));
    await connA.closed;
    expect(colA.count()).toBe(0);
    expect(setup.logs.some((line) => line.includes("code=4401") && line.includes("stream=dashboard"))).toBe(true);

    const devB = generateX25519();
    setup.devices.add(devB.publicKey, "dev-b");
    const connB = await dial(setup, { ...devB, publicKey: devB.publicKey }, founder, undefined, "dashboard");
    const colB = new LineCollector();
    connB.client.onData((b) => colB.push(b));
    connB.send(
      encodeDashboardLine({
        t: "subscribe",
        sourceId: "omo-1",
        sessionRelPath: "sessions/main.jsonl",
        selectedLeafId: branched.leafA,
        workersDirRelPath: "workers",
      }),
    );
    expect(parseDashboardHostLine(await colB.nextLine()).t).toBe("snapshot");

    setup.devices.revoke(base64urlEncode(devB.publicKey));
    writeFileSync(
      join(omoRoot, "workers", "w-post-revoke.json"),
      JSON.stringify({
        task_id: "st_must_never_leak",
        parent_session_id: "sess-dash-stream",
        description: "SECRET_POST_REVOKE",
        agent_type: "quick",
        status: "running",
      }),
      "utf8",
    );
    triggerWatch?.();
    clock.advanceBy(10);
    await connB.closed;
    expect(colB.count()).toBe(0);
  });

  test("slow consumer drops and coalesces frames without stalling concurrent hc stream", async () => {
    const { omoRoot, registry, branched } = createOmoDashboardFixture();
    let windowOpen = true;
    const sentFrames: string[] = [];
    let droppedTotal = 0;
    let triggerWatch: (() => void) | undefined;
    let onDataHandler: ((bytes: Uint8Array) => void) | undefined;
    const clock = new FakeClock();

    const slowLink: DashboardLink = {
      send: (bytes) => {
        sentFrames.push(decoder.decode(bytes));
      },
      onData: (handler) => {
        onDataHandler = (b) => void handler(b);
      },
      onClose: () => {},
      close: () => {},
      availableWindow: () => (windowOpen ? 65_536 : 0),
    };

    serveDashboardStream(slowLink, {
      registry,
      clock,
      coalesceMs: 10,
      reconcileMs: 60_000,
      retryFlushMs: 5,
      onDroppedFrame: (count) => {
        droppedTotal = count;
      },
      watchDir: (_dir, onChange) => {
        triggerWatch = onChange;
        return { close: () => {} };
      },
    });

    onDataHandler?.(
      encoder.encode(
        encodeDashboardLine({
          t: "subscribe",
          sourceId: "omo-1",
          sessionRelPath: "sessions/main.jsonl",
          selectedLeafId: branched.leafA,
          workersDirRelPath: "workers",
        }),
      ),
    );
    expect(sentFrames.length).toBe(1);

    windowOpen = false;
    for (let i = 1; i <= 4; i += 1) {
      writeFileSync(
        join(omoRoot, "workers", "w-burst.json"),
        JSON.stringify({
          task_id: "st_burst",
          parent_session_id: "sess-dash-stream",
          description: `burst-${i}`,
          agent_type: "quick",
          status: "running",
        }),
        "utf8",
      );
      triggerWatch?.();
      clock.advanceBy(15);
    }
    expect(sentFrames.length).toBe(1);
    expect(droppedTotal).toBeGreaterThanOrEqual(3);

    const { dir, m: founder } = side("alpha");
    const member = machine("beta");
    const setup = gatewayOn(founder, member, { dir });
    const hcKey = generateX25519();
    setup.devices.add(hcKey.publicKey, "hc-client");
    const hcConn = await dial(setup, { ...hcKey, publicKey: hcKey.publicKey }, founder, CLIENT);
    await setup.pipe.reached;
    expect(setup.pipe.text()).toBe(CLIENT);
    hcConn.client.close();
    await hcConn.closed;

    windowOpen = true;
    clock.advanceBy(5);
    expect(sentFrames.length).toBe(2);
    const coalesced = parseDashboardHostLine(sentFrames[1] ?? "");
    expect(coalesced.t).toBe("update");
    if (coalesced.t === "update") {
      expect(coalesced.baseSeq).toBe(1);
      expect(coalesced.snapshot.workers.workers.some((worker: WorkerDto) => worker.description === "burst-4")).toBe(
        true,
      );
    }
  });
});
