import {
  base64urlEncode,
  CloseCode,
  generateHostIdentity,
  generateX25519,
  rawStaticKey,
  secureLink,
} from "@doriface/crypto";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalDashboardBootstrap, LocalDashboardClients } from "../../../host/src/dashboard/local-client.ts";
import { OmOSourceRegistry } from "../../../host/src/dashboard/sources.ts";
import { serveDashboardStream } from "../../../host/src/dashboard/stream.ts";
import { LiveSessions } from "../../../host/src/e2ee/sessions.ts";
import { createGateway } from "../../../host/src/gateway.ts";
import { DeviceStore } from "../../../host/src/state/devices.ts";
import { PairingStore } from "../../../host/src/state/pairing.ts";
import {
  branchedSessionFixture,
  WORKER_SECRET_SENTINEL,
  workerTreeFixture,
} from "../../../host/src/testing/omo-fixtures.ts";
import { isCodeChunkUrl } from "../pwa/code-chunks.ts";
import { isIconFont } from "../pwa/icon-font-cache.ts";
import { type KeyValueStore } from "../storage/idb.ts";
import { telemetryConsentStore } from "../telemetry/runtime.ts";
import {
  DashboardStreamClient,
  type DashboardSnapshot,
  type DashboardSubscribeTarget,
  type DashboardTransportLink,
  MAX_DASHBOARD_CLIENT_QUEUE,
} from "./dashboard-stream.ts";
import { LoopbackAddressError } from "./loopback-address.ts";
import type { RelayDeps } from "./relay-deps.ts";
import { type ConnectionSettings, DEFAULT_SETTINGS } from "./settings.ts";
import { SuitePins } from "./suite-pins.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const tempDirs: string[] = [];
const stoppers: (() => Promise<void> | void)[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(stoppers.splice(0).map((stop) => Promise.resolve(stop())));
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

function memoryKv(): KeyValueStore {
  const map = new Map<string, unknown>();
  return {
    get: async (key) => map.get(key),
    put: async (key, value) => {
      if (value === null || value === undefined) map.delete(key);
      else map.set(key, value);
    },
  };
}

function makeDeps(keyPair = generateX25519()): {
  readonly deps: RelayDeps;
  readonly keyPair: ReturnType<typeof generateX25519>;
} {
  const storage = memoryKv();
  return {
    keyPair,
    deps: {
      loadDeviceKey: async () => rawStaticKey(keyPair),
      pins: new SuitePins(storage),
    },
  };
}

function makeSnapshot(revision: number, marker: string): DashboardSnapshot {
  return {
    v: 1,
    sourceId: "omo-1",
    sessionId: "sess-1",
    selectedLeafId: "leaf-a",
    branchEntryIds: ["root", "leaf-a"],
    todo: {
      availability: "current",
      phases: [{ name: "Phase 1", tasks: [{ content: marker, status: "in_progress" }] }],
      ask: null,
      sourceEntryId: "leaf-a",
      counts: { total: 1, closed: 0, open: 1, completed: 0, dropped: 0, inProgress: 1, pending: 0 },
      phaseSummaries: [
        {
          key: '["Phase 1",0]',
          phaseIndex: 0,
          taskKeys: [`["Phase 1",0,${JSON.stringify(marker)},0]`],
          counts: { total: 1, closed: 0, open: 1, completed: 0, dropped: 0, inProgress: 1, pending: 0 },
        },
      ],
      target: {
        phaseIndex: 0,
        taskIndex: 0,
        phaseName: "Phase 1",
        key: `["Phase 1",0,${JSON.stringify(marker)},0]`,
        content: marker,
        status: "in_progress",
      },
      skippedMalformedLines: 0,
    },
    dag: { runs: [], limited: false, skippedMalformedFiles: 0, skippedForeignRuns: 0, skippedUnsupportedSchema: 0 },
    workers: { workers: [], limited: false, skippedMalformedFiles: 0 },
    collab: {
      cards: [],
      advisor: { state: "none", jobId: null, consults: 0, stops: 0, lastAt: null, limited: false },
      limited: false,
      totalMatched: 0,
      skippedMalformedLines: 0,
    },
    revision,
    capturedAt: 1_700_000_000_000 + revision,
  };
}

function createFakeTransportLink(): {
  readonly link: DashboardTransportLink;
  readonly sentLines: string[];
  pushHostLine(frame: object): void;
  closeFromPeer(error?: Error): void;
} {
  const dataHandlers = new Set<(bytes: Uint8Array) => void>();
  const closeHandlers = new Set<(error: Error | undefined) => void>();
  const sentLines: string[] = [];
  let closed = false;

  return {
    sentLines,
    link: {
      send: (bytes) => {
        if (!closed) sentLines.push(decoder.decode(bytes));
      },
      onData: (handler) => {
        dataHandlers.add(handler);
        return () => dataHandlers.delete(handler);
      },
      onClose: (handler) => {
        closeHandlers.add(handler);
        return () => closeHandlers.delete(handler);
      },
      close: () => {
        if (closed) return;
        closed = true;
        for (const handler of closeHandlers) handler(undefined);
      },
    },
    pushHostLine: (frame) => {
      const bytes = encoder.encode(`${JSON.stringify(frame)}\n`);
      for (const handler of dataHandlers) handler(bytes);
    },
    closeFromPeer: (error) => {
      if (closed) return;
      closed = true;
      for (const handler of closeHandlers) handler(error);
    },
  };
}

function waitForClientState(client: DashboardStreamClient, check: () => boolean, timeoutMs = 3_000): Promise<void> {
  if (check()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(new Error("timed out waiting for dashboard stream state"));
    }, timeoutMs);
    const off = client.subscribeListener(() => {
      if (!check()) return;
      clearTimeout(timer);
      off();
      resolve();
    });
  });
}

describe("Todo 10 local Noise dashboard bootstrap and stream client", () => {
  test("local-only profile bootstraps over Bearer loopback and streams Noise /v1/e2ee without /v1/push", async () => {
    const stateDir = join(makeTempDir("dh-t10-state-"), "state");
    const omoRoot = makeTempDir("dh-t10-omo-");
    mkdirSync(join(omoRoot, "sessions"), { recursive: true });
    mkdirSync(join(omoRoot, "workers"), { recursive: true });
    const branched = branchedSessionFixture("sess-local-noise");
    writeFileSync(join(omoRoot, "sessions", "main.jsonl"), branched.jsonl, "utf8");
    const wt = workerTreeFixture();
    for (const [idx, rec] of wt.records.entries()) {
      const scoped =
        rec.parent_session_id === wt.rootSessionId
          ? Object.assign({}, rec, { parent_session_id: "sess-local-noise" })
          : rec;
      writeFileSync(join(omoRoot, "workers", `w-${idx}.json`), JSON.stringify(scoped), "utf8");
    }

    const registry = new OmOSourceRegistry();
    registry.register({ id: "omo-1", rootDir: omoRoot });
    const identity = generateHostIdentity();
    const devices = new DeviceStore(stateDir);
    const pairing = new PairingStore(stateDir);
    const logs: string[] = [];
    let triggerWatch: (() => void) | undefined;

    const localDashboard = new LocalDashboardClients({
      onRevoked: () => {
        sessions.closeRevoked();
      },
    });
    const sessions = new LiveSessions(
      devices,
      (line) => logs.push(line),
      undefined,
      undefined,
      undefined,
      localDashboard,
    );
    const token = "loopback-secret-token-for-dashboard-bootstrap-test";
    const gateway = createGateway({
      token,
      hostVersion: "0.1.60",
      hcVersion: "0.1.22",
      log: (line) => logs.push(line),
      openPipe: () => {
        throw new Error("hc pipe must not open for dashboard stream");
      },
      dashboardBootstrap: createLocalDashboardBootstrap({ identity, clients: localDashboard }),
      dashboard: (link) =>
        serveDashboardStream(link, {
          registry,
          coalesceMs: 10,
          reconcileMs: 60_000,
          watchDir: (_dir, onChange) => {
            triggerWatch = onChange;
            return { close: () => {} };
          },
        }),
      e2ee: {
        identity,
        devices,
        pairing,
        lanUrls: [],
        sessions,
        policy: {
          plan: "open",
          limits: {
            machines: Number.POSITIVE_INFINITY,
            devices: Number.POSITIVE_INFINITY,
            sessions: Number.POSITIVE_INFINITY,
          },
          withoutFeatures: [],
        },
        live: { count: (replacing) => sessions.count(replacing) },
        localDashboard,
        log: (line) => logs.push(line),
      },
    });

    const seenHttpPaths: string[] = [];
    const seenFetchInits: { readonly url: string; readonly cache: RequestCache | undefined }[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req, srv) {
        seenHttpPaths.push(new URL(req.url).pathname);
        return gateway.app.fetch(req, srv);
      },
      websocket: gateway.websocket,
    });
    stoppers.push(async () => {
      await gateway.closeAll();
      await server.stop(true);
    });

    const { deps, keyPair } = makeDeps();
    const settings: ConnectionSettings = {
      ...DEFAULT_SETTINGS,
      mode: "loopback",
      loopbackUrl: `ws://127.0.0.1:${server.port}/v1/hc`,
      token,
    };
    const target: DashboardSubscribeTarget = {
      sourceId: "omo-1",
      sessionRelPath: "sessions/main.jsonl",
      selectedLeafId: branched.leafA,
      workersDirRelPath: "workers",
    };

    const client = new DashboardStreamClient();
    await client.connect(settings, target, {
      deps,
      fetchImpl: (input, init) => {
        seenFetchInits.push({ url: String(input), cache: init?.cache });
        return fetch(input, init);
      },
    });
    stoppers.push(() => client.close());

    await waitForClientState(client, () => client.state.snapshot !== null && client.state.seq === 1);

    expect(client.state.phase).toBe("open");
    expect(client.state.transport).toBe("noise-loopback");
    expect(client.state.epoch).toBe(1);
    expect(client.state.seq).toBe(1);
    expect(client.state.snapshot?.todo.target?.content).toBe("A only");
    expect(seenHttpPaths).toEqual(["/v1/dashboard/bootstrap", "/v1/e2ee"]);
    expect(seenHttpPaths.some((p) => p.includes("push"))).toBe(false);
    expect(seenFetchInits).toEqual([
      { url: `http://127.0.0.1:${server.port}/v1/dashboard/bootstrap`, cache: "no-store" },
    ]);
    const serialized = JSON.stringify(client.state.snapshot);
    expect(serialized).not.toContain("B only");
    expect(serialized).not.toContain(WORKER_SECRET_SENTINEL);
    expect(devices.list()).toHaveLength(0);

    writeFileSync(
      join(omoRoot, "workers", "w-live.json"),
      JSON.stringify({
        task_id: "st_wave5_live",
        parent_session_id: "sess-local-noise",
        description: "live wave5 worker",
        agent_type: "quick",
        status: "running",
      }),
      "utf8",
    );
    triggerWatch?.();
    await waitForClientState(client, () => client.state.seq === 2);

    expect(client.state.epoch).toBe(1);
    expect(client.state.seq).toBe(2);
    expect(client.state.snapshot?.workers.workers.some((w) => w.id === "st_wave5_live")).toBe(true);

    client.ping("wave5-ping");
    await waitForClientState(client, () => client.state.lastPongId === "wave5-ping");

    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/v1/e2ee`, ["doriface.v1"]);
    ws.binaryType = "arraybuffer";
    await new Promise<void>((resolve) => ws.addEventListener("open", () => resolve()));
    const closedCodes: number[] = [];
    const hcLink = {
      send: (bytes: Uint8Array) => ws.send(new Uint8Array(bytes)),
      onData: (cb: (bytes: Uint8Array) => void) => {
        const fn = (ev: MessageEvent<unknown>) => {
          if (ev.data instanceof ArrayBuffer) cb(new Uint8Array(ev.data));
        };
        ws.addEventListener("message", fn);
        return () => ws.removeEventListener("message", fn);
      },
      onClose: (cb: (err?: Error) => void) => {
        const fn = (ev: CloseEvent) => {
          closedCodes.push(ev.code);
          cb(new Error(`closed ${ev.code}`));
        };
        ws.addEventListener("close", fn);
        return () => ws.removeEventListener("close", fn);
      },
      close: () => ws.close(1000),
    };
    await expect(
      secureLink(hcLink, {
        role: "initiator",
        hostId: identity.hostId,
        staticKey: rawStaticKey(keyPair),
        remoteStatic: identity.noise.publicKey,
        stream: "hc",
      }),
    ).rejects.toThrow();
    expect(
      closedCodes.includes(CloseCode.UnknownDevice) ||
        logs.some((l) => l.includes("code=4401") && l.includes("stream=hc")),
    ).toBe(true);
    ws.close();

    await expect(
      client.connect({ ...settings, loopbackUrl: "ws://192.168.1.50:7766/v1/hc" }, target, { deps }),
    ).rejects.toThrow(LoopbackAddressError);

    const unauthBootstrap = await fetch(`http://127.0.0.1:${server.port}/v1/dashboard/bootstrap`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientStaticPub: base64urlEncode(keyPair.publicKey) }),
    });
    expect(unauthBootstrap.status).toBe(401);

    const zeroKeyBootstrap = await fetch(`http://127.0.0.1:${server.port}/v1/dashboard/bootstrap`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ clientStaticPub: base64urlEncode(new Uint8Array(32)) }),
    });
    expect(zeroKeyBootstrap.status).toBe(400);

    expect(localDashboard.revoke(base64urlEncode(keyPair.publicKey))).toBe(true);
    await waitForClientState(client, () => client.state.phase === "error" || client.state.phase === "closed");
    expect(logs.some((line) => line.includes("code=4401") && line.includes("stream=dashboard"))).toBe(true);
  });

  test("baseSeq gap and epoch mismatch trigger clean snapshot resync; bounded queue drops/coalesces and SW/telemetry keep 0 dashboard entries", async () => {
    const fake = createFakeTransportLink();
    const client = new DashboardStreamClient({ maxQueue: MAX_DASHBOARD_CLIENT_QUEUE });
    const target: DashboardSubscribeTarget = {
      sourceId: "omo-1",
      sessionRelPath: "sessions/main.jsonl",
      selectedLeafId: "leaf-a",
    };

    const cachedEntries = new Map<string, string>();
    const fakeCaches = {
      open: async (_name: string) => ({
        put: async (req: Request | string, res: Response) => {
          cachedEntries.set(typeof req === "string" ? req : req.url, await res.text());
        },
        match: async () => undefined,
      }),
    };
    const origCaches = Object.getOwnPropertyDescriptor(globalThis, "caches");
    Object.defineProperty(globalThis, "caches", { value: fakeCaches, configurable: true });
    const trackedTelemetry: { readonly name: string; readonly attrs: string }[] = [];
    const origTrack = telemetryConsentStore.track.bind(telemetryConsentStore);
    telemetryConsentStore.track = (name, attrs) => {
      trackedTelemetry.push({ name, attrs: JSON.stringify(attrs ?? {}) });
      return Promise.resolve(true);
    };
    stoppers.push(() => {
      if (origCaches !== undefined) Object.defineProperty(globalThis, "caches", origCaches);
      else Reflect.deleteProperty(globalThis, "caches");
      telemetryConsentStore.track = origTrack;
    });

    client.attach(fake.link, "noise-loopback");
    client.subscribe(target);
    expect(fake.sentLines).toHaveLength(1);
    expect(JSON.parse(fake.sentLines[0] ?? "")).toMatchObject({
      t: "subscribe",
      sourceId: "omo-1",
      selectedLeafId: "leaf-a",
    });

    fake.pushHostLine({ t: "snapshot", epoch: 1, seq: 1, snapshot: makeSnapshot(1, "initial-snap") });
    expect(client.state.epoch).toBe(1);
    expect(client.state.seq).toBe(1);
    expect(client.state.snapshot?.todo.target?.content).toBe("initial-snap");

    fake.pushHostLine({ t: "update", epoch: 1, baseSeq: 1, seq: 2, snapshot: makeSnapshot(2, "ordered-delta") });
    expect(client.state.seq).toBe(2);
    expect(client.state.snapshot?.todo.target?.content).toBe("ordered-delta");

    fake.pushHostLine({
      t: "update",
      epoch: 1,
      baseSeq: 3,
      seq: 4,
      snapshot: makeSnapshot(4, "gapped-must-not-apply"),
    });
    expect(client.state.phase).toBe("resyncing");
    expect(client.state.resyncCount).toBe(1);
    expect(client.state.snapshot?.todo.target?.content).toBe("ordered-delta");
    expect(fake.sentLines).toHaveLength(2);
    expect(JSON.parse(fake.sentLines[1] ?? "")).toMatchObject({
      t: "subscribe",
      sourceId: "omo-1",
      selectedLeafId: "leaf-a",
    });

    fake.pushHostLine({ t: "update", epoch: 1, baseSeq: 4, seq: 5, snapshot: makeSnapshot(5, "stale-during-resync") });
    expect(client.state.snapshot?.todo.target?.content).toBe("ordered-delta");

    fake.pushHostLine({ t: "snapshot", epoch: 2, seq: 1, snapshot: makeSnapshot(6, "resynced-snap") });
    expect(client.state.phase).toBe("open");
    expect(client.state.epoch).toBe(2);
    expect(client.state.seq).toBe(1);
    expect(client.state.snapshot?.todo.target?.content).toBe("resynced-snap");

    client.setPaused(true);
    for (let seq = 2; seq <= 11; seq += 1) {
      fake.pushHostLine({
        t: "update",
        epoch: 2,
        baseSeq: seq - 1,
        seq,
        snapshot: makeSnapshot(6 + seq, `burst-${seq}`),
      });
    }
    expect(client.state.queueLength).toBeLessThanOrEqual(MAX_DASHBOARD_CLIENT_QUEUE);
    expect(client.state.droppedFrames).toBeGreaterThanOrEqual(6);
    client.setPaused(false);
    expect(client.state.seq).toBe(11);
    expect(client.state.snapshot?.todo.target?.content).toBe("burst-11");

    const bootstrapUrl = new URL("https://127.0.0.1:7766/v1/dashboard/bootstrap");
    const e2eeUrl = new URL("https://127.0.0.1:7766/v1/e2ee");
    expect(isIconFont(bootstrapUrl) || isCodeChunkUrl(bootstrapUrl)).toBe(false);
    expect(isIconFont(e2eeUrl) || isCodeChunkUrl(e2eeUrl)).toBe(false);
    expect(cachedEntries.size).toBe(0);
    expect(trackedTelemetry).toHaveLength(0);
  });

  test("reconnecting detaches and closes previous link so late frames or close on old link cannot corrupt new link or block gap resync", () => {
    const dataHandlers = new Set<(bytes: Uint8Array) => void>();
    const closeHandlers = new Set<(error?: Error) => void>();
    let link1Closed = false;
    let link1UnsubCount = 0;
    const link1: DashboardTransportLink = {
      send: () => {},
      onData: (handler) => {
        dataHandlers.add(handler);
        return () => {
          link1UnsubCount += 1;
        };
      },
      onClose: (handler) => {
        closeHandlers.add(handler);
        return () => {
          link1UnsubCount += 1;
        };
      },
      close: () => {
        link1Closed = true;
        for (const handler of closeHandlers) handler(undefined);
      },
    };

    const link2 = createFakeTransportLink();
    const client = new DashboardStreamClient();
    const target: DashboardSubscribeTarget = {
      sourceId: "omo-1",
      sessionRelPath: "sessions/main.jsonl",
      selectedLeafId: "leaf-a",
    };

    client.attach(link1, "noise-loopback");
    client.subscribe(target);
    for (const handler of dataHandlers) {
      handler(
        encoder.encode(
          `${JSON.stringify({ t: "snapshot", epoch: 1, seq: 1, snapshot: makeSnapshot(1, "link1-snap") })}\n`,
        ),
      );
    }
    expect(client.state.snapshot?.todo.target?.content).toBe("link1-snap");

    const partialHangul = encoder.encode('{"t":"update","partial":"한');
    const cutMidUtf8 = partialHangul.subarray(0, partialHangul.length - 1);
    for (const handler of dataHandlers) handler(cutMidUtf8);

    client.attach(link2.link, "noise-loopback");
    client.subscribe(target);
    expect(link1Closed).toBe(true);
    expect(link1UnsubCount).toBe(2);
    expect(client.state.phase).toBe("open");

    link2.pushHostLine({ t: "snapshot", epoch: 2, seq: 1, snapshot: makeSnapshot(2, "link2-snap") });
    expect(client.state.epoch).toBe(2);
    expect(client.state.snapshot?.todo.target?.content).toBe("link2-snap");

    for (const handler of dataHandlers) {
      handler(
        encoder.encode(
          `${JSON.stringify({ t: "snapshot", epoch: 99, seq: 1, snapshot: makeSnapshot(99, "stale-link1-poison") })}\n`,
        ),
      );
    }
    for (const handler of closeHandlers) {
      handler(new Error("late old link close"));
    }
    expect(client.state.phase).toBe("open");
    expect(client.state.epoch).toBe(2);
    expect(client.state.snapshot?.todo.target?.content).toBe("link2-snap");

    link2.pushHostLine({ t: "update", epoch: 2, baseSeq: 5, seq: 6, snapshot: makeSnapshot(3, "gapped-on-link2") });
    expect(client.state.phase).toBe("resyncing");
    expect(link2.sentLines).toHaveLength(2);
    expect(JSON.parse(link2.sentLines[1] ?? "")).toMatchObject({ t: "subscribe", sourceId: "omo-1" });
  });

  test("loopback /v1/dashboard/sources registers OmO root behind Bearer auth and streams live sessionId=latest updates", async () => {
    const rootDir = makeTempDir("dh-t10-src-");
    const stateDir = join(makeTempDir("dh-t10-src-state-"), "state");

    mkdirSync(join(rootDir, "sessions", "--repo--"), { recursive: true });
    const sessionPath = join(rootDir, "sessions", "--repo--", "2026-12-14_ses-stream-live.jsonl");
    writeFileSync(
      sessionPath,
      [
        JSON.stringify({ type: "session", version: 3, id: "ses-stream-live" }),
        JSON.stringify({
          type: "custom",
          id: "e1",
          parentId: null,
          customType: "senpi.todo-state",
          data: { schema: "v2", phases: [{ name: "Phase 1", tasks: [{ content: "Step one", status: "in_progress" }] }] },
        }),
      ].join("\n") + "\n",
      "utf8",
    );

    const registry = new OmOSourceRegistry({ stateDir });
    const identity = generateHostIdentity();
    const devices = new DeviceStore(stateDir);
    const pairing = new PairingStore(stateDir);
    const localDashboard = new LocalDashboardClients({
      onRevoked: () => {
        sessions.closeRevoked();
      },
    });
    const sessions = new LiveSessions(devices, () => {}, undefined, undefined, undefined, localDashboard);
    const token = "loopback-sources-test-token-123456";
    let triggerWatch: (() => void) | undefined;
    const gateway = createGateway({
      token,
      hostVersion: "0.1.60",
      hcVersion: "0.1.22",
      log: () => {},
      openPipe: () => {
        throw new Error("hc pipe must not open");
      },
      dashboardBootstrap: createLocalDashboardBootstrap({ identity, clients: localDashboard }),
      dashboardSources: {
        list: () => registry.list(),
        register: (body: unknown) => {
          if (typeof body !== "object" || body === null || typeof Reflect.get(body, "rootDir") !== "string") {
            return { error: "missing rootDir" };
          }
          const source = registry.registerOrReuse({
            preferredId: typeof Reflect.get(body, "id") === "string" ? String(Reflect.get(body, "id")) : "omo",
            rootDir: String(Reflect.get(body, "rootDir")),
          });
          return { ok: true as const, source };
        },
      },
      dashboard: (link) =>
        serveDashboardStream(link, {
          registry,
          coalesceMs: 10,
          reconcileMs: 60_000,
          watchDir: (_dir, onChange) => {
            triggerWatch = onChange;
            return { close: () => {} };
          },
        }),
      e2ee: {
        identity,
        devices,
        pairing,
        lanUrls: [],
        sessions,
        policy: {
          plan: "open",
          limits: { machines: Number.POSITIVE_INFINITY, devices: Number.POSITIVE_INFINITY, sessions: Number.POSITIVE_INFINITY },
          withoutFeatures: [],
        },
        live: { count: (replacing) => sessions.count(replacing) },
        localDashboard,
        log: () => {},
      },
    });
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: gateway.app.fetch, websocket: gateway.websocket });
    stoppers.push(async () => {
      await gateway.closeAll();
      await server.stop(true);
    });

    const unauth = await fetch(`http://127.0.0.1:${server.port}/v1/dashboard/sources`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "omo", rootDir }),
    });
    expect(unauth.status).toBe(401);

    const reg = await fetch(`http://127.0.0.1:${server.port}/v1/dashboard/sources`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ id: "omo", rootDir }),
    });
    expect(reg.status).toBe(200);

    const { deps } = makeDeps();
    const settings: ConnectionSettings = {
      ...DEFAULT_SETTINGS,
      mode: "loopback",
      loopbackUrl: `ws://127.0.0.1:${server.port}/v1/hc`,
      token,
    };
    const client = new DashboardStreamClient();
    await client.connect(settings, { sourceId: "omo", sessionId: "ses-stream-live", selectedLeafId: "latest" }, { deps });
    stoppers.push(() => client.close());

    await waitForClientState(client, () => client.state.seq === 1);
    expect(client.state.snapshot?.todo.target?.content).toBe("Step one");

    writeFileSync(
      sessionPath,
      `${JSON.stringify({
        type: "custom",
        id: "e2",
        parentId: "e1",
        customType: "senpi.todo-state",
        data: { schema: "v2", phases: [{ name: "Phase 1", tasks: [{ content: "Step two", status: "in_progress" }] }] },
      })}\n`,
      { encoding: "utf8", flag: "a" },
    );
    triggerWatch?.();
    await waitForClientState(client, () => client.state.seq === 2);
    expect(client.state.snapshot?.todo.target?.content).toBe("Step two");
  });
});
