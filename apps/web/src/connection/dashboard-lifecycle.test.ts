import { expect, test } from "bun:test";
import { maintainDashboardStream } from "./dashboard-lifecycle.ts";
import { DashboardStreamClient } from "./dashboard-stream.ts";

function setup(dial: (signal: AbortSignal) => Promise<void>, now = () => 0) {
  const client = new DashboardStreamClient();
  const pending = new Map<() => void, number>();
  const delays = (): number[] => [...pending.values()];
  const stop = maintainDashboardStream(
    client,
    dial,
    (run, ms) => {
      pending.set(run, ms);
      return () => void pending.delete(run);
    },
    now,
  );
  return {
    client,
    delays,
    stop,
    next: async () => {
      const next = pending.keys().next().value;
      if (next === undefined) throw new Error("Expected a dashboard retry");
      pending.delete(next);
      next();
      await Promise.resolve();
    },
  };
}

test("failed dashboard dials use one capped backoff timer and stop with the owning pane", async () => {
  const signals: AbortSignal[] = [];
  const loop = setup(async (signal) => {
    signals.push(signal);
    throw new Error("offline");
  });
  await Promise.resolve();
  await [2_000, 4_000, 8_000, 16_000, 30_000].reduce(async (previous, delay) => {
    await previous;
    expect(loop.delays()).toEqual([delay]);
    await loop.next();
  }, Promise.resolve());
  expect(loop.delays()).toEqual([30_000]);
  loop.stop();
  expect(loop.delays()).toEqual([]);
  expect(signals).toHaveLength(6);
  expect(signals.every((signal) => signal.aborted)).toBe(true);
});

test("startup retries back off on an open transport, stop after a snapshot, and ignore permanent errors", async () => {
  let receive: ((bytes: Uint8Array) => void) | undefined;
  let dials = 0;
  let now = 0;
  const loop = setup(
    async () => void (dials += 1),
    () => now,
  );
  loop.client.attach(
    {
      send: () => undefined,
      onData: (listener) => {
        receive = listener;
        return () => undefined;
      },
      onClose: () => () => undefined,
      close: () => undefined,
    },
    "noise-loopback",
  );
  const frame = (json: string): void => receive?.(new TextEncoder().encode(`${json}\n`));
  const startupError = (): void => frame('{"t":"error","code":"ENOENT","message":"not yet"}');
  startupError(); // Even a frame during the initial async attempt is observed as it settles.
  await Promise.resolve();
  expect(loop.delays()).toEqual([750]);
  await loop.next();
  startupError();
  startupError();
  expect(loop.delays()).toEqual([1_500]);
  const sequenceChanges: (number | null)[] = [];
  const unsubscribe = loop.client.subscribeListener(() => sequenceChanges.push(loop.client.state.seq));
  frame(
    '{"t":"snapshot","epoch":1,"seq":1,"snapshot":{"v":1,"sourceId":"omo","sessionId":"s",' +
      '"selectedLeafId":"leaf","branchEntryIds":[],"revision":1,"capturedAt":1,' +
      '"todo":{},"collab":{},"workers":{},"dag":{}}}',
  );
  unsubscribe();
  expect(sequenceChanges).toEqual([1]);
  expect(loop.client.state.epoch).toBe(1);
  expect(loop.delays()).toEqual([]);
  expect(dials).toBe(2);

  now = 11_000;
  loop.client.close();
  expect(loop.delays()).toEqual([2_000]);
  await loop.next();
  loop.stop();

  const permanent = setup(async () => undefined);
  permanent.client.attach(
    {
      send: () => undefined,
      onData: (listener) => {
        receive = listener;
        return () => undefined;
      },
      onClose: () => () => undefined,
      close: () => undefined,
    },
    "noise-loopback",
  );
  frame('{"t":"error","code":"EACCES","message":"refused"}');
  await Promise.resolve();
  expect(permanent.client.state.lastError).toBe("EACCES: refused");
  expect(permanent.delays()).toEqual([]);
  permanent.stop();
});
