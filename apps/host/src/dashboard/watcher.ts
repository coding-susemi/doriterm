import { existsSync } from "node:fs";
import { watch } from "node:fs/promises";
import { dirname } from "node:path";
import type { DashboardProjectionTarget, DashboardSnapshot } from "./projection.ts";

export const COALESCE_MS = 250;
export const RECONCILE_MS = 2_000;

export type TimerHandle = ReturnType<typeof setTimeout>;

export interface DashboardClock {
  now(): number;
  setTimeout(callback: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
  setInterval(callback: () => void, ms: number): TimerHandle;
  clearInterval(handle: TimerHandle): void;
}

export interface SharedWatchHandle {
  close(): void;
}

export type WatchDirFactory = (
  canonicalDir: string,
  onChange: () => void,
  onError: (error: Error) => void,
) => SharedWatchHandle;

export interface DashboardWatcherStats {
  readonly watcherCount: number;
  readonly refreshCount: number;
  readonly coalesceTriggers: number;
  readonly reconcileTicks: number;
}

export interface DashboardProjectionWatcher {
  start(): DashboardSnapshot;
  refresh(): DashboardSnapshot;
  snapshot(): DashboardSnapshot;
  stats(): DashboardWatcherStats;
  stop(): void;
}

export interface DashboardWatcherConfig {
  readonly target: DashboardProjectionTarget;
  readonly projectSnapshot: (
    target: DashboardProjectionTarget,
    options: { readonly revision?: number; readonly now?: number },
  ) => DashboardSnapshot;
  readonly coalesceMs?: number | undefined;
  readonly reconcileMs?: number | undefined;
  readonly clock?: DashboardClock | undefined;
  readonly watchDir?: WatchDirFactory | undefined;
  readonly onSnapshot?: ((snapshot: DashboardSnapshot) => void) | undefined;
  readonly onError?: ((error: Error) => void) | undefined;
}

const DEFAULT_CLOCK: DashboardClock = {
  now: () => Date.now(),
  setTimeout: (cb, ms) => setTimeout(cb, ms),
  clearTimeout: (handle) => clearTimeout(handle),
  setInterval: (cb, ms) => setInterval(cb, ms),
  clearInterval: (handle) => clearInterval(handle),
};

const defaultWatchDir: WatchDirFactory = (canonicalDir, onChange, onError) => {
  const stop = new AbortController();
  void (async () => {
    try {
      for await (const watchEvent of watch(canonicalDir, { signal: stop.signal, persistent: false })) {
        void watchEvent;
        onChange();
      }
    } catch (error) {
      if (!stop.signal.aborted) onError(error instanceof Error ? error : new Error(String(error)));
    }
  })();
  return { close: () => stop.abort() };
};

function snapshotSignature(snapshot: DashboardSnapshot): string {
  return JSON.stringify({
    sourceId: snapshot.sourceId,
    sessionId: snapshot.sessionId,
    selectedLeafId: snapshot.selectedLeafId,
    branchEntryIds: snapshot.branchEntryIds,
    todo: snapshot.todo,
    dag: snapshot.dag,
    workers: snapshot.workers,
    collab: snapshot.collab,
    bindingError: snapshot.bindingError,
  });
}

function collectWatchDirs(target: DashboardProjectionTarget): readonly string[] {
  const dirs = new Set<string>();
  const addParent = (relPath: string | undefined, isDir: boolean): void => {
    if (relPath === undefined) return;
    const candidate = isDir ? relPath : dirname(relPath);
    const { canonicalPath } = target.registry.resolveWithin(target.sourceId, candidate === "." ? "" : candidate);
    if (existsSync(canonicalPath)) dirs.add(canonicalPath);
  };
  for (const rel of [target.sessionRelPath, target.collabRelPath, target.advisorRelPath]) addParent(rel, false);
  for (const rel of [target.dagDirRelPath, target.workersDirRelPath]) addParent(rel, true);
  for (const rel of [...(target.dagRelPaths ?? []), ...(target.workerRelPaths ?? [])]) addParent(rel, false);
  if (dirs.size === 0) dirs.add(target.registry.requireSource(target.sourceId).canonicalRoot);
  return [...dirs].toSorted();
}

export function startSharedDashboardWatcher(options: DashboardWatcherConfig): DashboardProjectionWatcher {
  const clock = options.clock ?? DEFAULT_CLOCK;
  const watchDir = options.watchDir ?? defaultWatchDir;
  const coalesceMs = options.coalesceMs ?? COALESCE_MS;
  const reconcileMs = options.reconcileMs ?? RECONCILE_MS;
  const watchers: SharedWatchHandle[] = [];
  let coalesceTimer: TimerHandle | undefined;
  let reconcileTimer: TimerHandle | undefined;
  let stopped = false;
  let started = false;
  let revision = 0;
  let lastSignature = "";
  let refreshCount = 0;
  let coalesceTriggers = 0;
  let reconcileTicks = 0;
  let current = options.projectSnapshot(options.target, { revision: 0, now: clock.now() });

  const runRefresh = (notifyIfChanged: boolean): DashboardSnapshot => {
    refreshCount += 1;
    const nextRaw = options.projectSnapshot(options.target, { revision: revision + 1, now: clock.now() });
    const sig = snapshotSignature(nextRaw);
    if (sig !== lastSignature || revision === 0) {
      revision += 1;
      lastSignature = sig;
      current = { ...nextRaw, revision };
      if (notifyIfChanged) options.onSnapshot?.(current);
    }
    return current;
  };

  const safeRefresh = (): void => {
    try {
      runRefresh(true);
    } catch (error) {
      options.onError?.(error instanceof Error ? error : new Error(String(error)));
    }
  };

  const scheduleCoalesce = (): void => {
    if (stopped) return;
    coalesceTriggers += 1;
    if (coalesceTimer !== undefined) clock.clearTimeout(coalesceTimer);
    coalesceTimer = clock.setTimeout(() => {
      coalesceTimer = undefined;
      if (!stopped) safeRefresh();
    }, coalesceMs);
  };

  return {
    start(): DashboardSnapshot {
      if (stopped) throw new Error("cannot start a stopped DashboardProjectionWatcher");
      if (!started) {
        started = true;
        runRefresh(false);
        for (const dir of collectWatchDirs(options.target)) {
          watchers.push(watchDir(dir, scheduleCoalesce, (error) => options.onError?.(error)));
        }
        reconcileTimer = clock.setInterval(() => {
          if (stopped) return;
          reconcileTicks += 1;
          safeRefresh();
        }, reconcileMs);
      }
      return current;
    },
    refresh: () => runRefresh(true),
    snapshot: () => current,
    stats: () => ({ watcherCount: watchers.length, refreshCount, coalesceTriggers, reconcileTicks }),
    stop(): void {
      if (stopped) return;
      stopped = true;
      if (coalesceTimer !== undefined) {
        clock.clearTimeout(coalesceTimer);
        coalesceTimer = undefined;
      }
      if (reconcileTimer !== undefined) {
        clock.clearInterval(reconcileTimer);
        reconcileTimer = undefined;
      }
      for (const handle of watchers.splice(0)) handle.close();
    },
  };
}
