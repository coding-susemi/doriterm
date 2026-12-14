import type { DashboardStreamClient } from "./dashboard-stream.ts";

const STABLE_MS = 10_000;
const MAX_RETRY_MS = 30_000;

type Stream = Pick<DashboardStreamClient, "state" | "subscribeListener" | "close">;
type Schedule = (run: () => void, ms: number) => () => void;

const after: Schedule = (run, ms) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

/** One retry loop for the visible binding. A socket opening alone does not prove the host found its session. */
export function maintainDashboardStream(
  client: Stream,
  connect: (signal: AbortSignal) => Promise<void>,
  schedule = after,
  now = () => performance.now(),
): () => void {
  const abort = new AbortController();
  let cancelRetry: (() => void) | undefined;
  let attempts = 0;
  let healthySince: number | undefined;
  let connecting = false;

  const retry = (initialMs: number): void => {
    if (abort.signal.aborted || connecting || cancelRetry !== undefined) return;
    if (healthySince !== undefined && now() - healthySince >= STABLE_MS) attempts = 0;
    healthySince = undefined;
    const delay = Math.min(MAX_RETRY_MS, initialMs * 2 ** attempts);
    attempts += 1;
    cancelRetry = schedule(() => {
      cancelRetry = undefined;
      void attempt();
    }, delay);
  };
  const changed = (): void => {
    const { phase, epoch, lastError } = client.state;
    if (phase === "closed" || phase === "error") {
      retry(2_000);
    } else if (epoch !== null && lastError === null) {
      healthySince ??= now();
      cancelRetry?.();
      cancelRetry = undefined;
    } else if (epoch === null && (lastError?.startsWith("ENOENT:") || lastError?.startsWith("UNREGISTERED:"))) {
      // Only these startup failures can resolve without changing the dashboard target.
      retry(750);
    }
  };
  const attempt = async (): Promise<void> => {
    if (abort.signal.aborted) return;
    connecting = true;
    try {
      await connect(abort.signal);
      connecting = false;
      if (!abort.signal.aborted) changed();
    } catch {
      connecting = false;
      retry(2_000);
    }
  };

  const unsubscribe = client.subscribeListener(changed);
  void attempt();
  return () => {
    abort.abort();
    unsubscribe();
    cancelRetry?.();
    client.close();
  };
}
