import { existsSync, readdirSync } from "node:fs";
import { discoverBinding } from "./binding.ts";
import { type CollabProjection, projectCollabBytes, readCollabProjection } from "./collab.ts";
import { type DagProjection, projectDagCheckpoints, readDagProjection } from "./dag.ts";
import { readSessionBranch } from "./session-branch.ts";
import { DashboardSourceError, type OmOSourceRegistry } from "./sources.ts";
import { projectTodoBranch, type TodoProjection } from "./todo.ts";
import {
  COALESCE_MS,
  type DashboardClock,
  type DashboardProjectionWatcher,
  type DashboardWatcherStats,
  RECONCILE_MS,
  type SharedWatchHandle,
  startSharedDashboardWatcher,
  type TimerHandle,
  type WatchDirFactory,
} from "./watcher.ts";
import { projectWorkers, readWorkersProjection, type WorkersProjection } from "./workers.ts";

export {
  COALESCE_MS,
  RECONCILE_MS,
  type DashboardClock,
  type DashboardProjectionWatcher,
  type DashboardWatcherStats,
  type SharedWatchHandle,
  type TimerHandle,
  type WatchDirFactory,
};

export interface DashboardProjectionTarget {
  readonly registry: OmOSourceRegistry;
  readonly sourceId: string;
  readonly sessionRelPath: string;
  readonly selectedLeafId: string;
  readonly dagRelPaths?: readonly string[] | undefined;
  readonly dagDirRelPath?: string | undefined;
  readonly workerRelPaths?: readonly string[] | undefined;
  readonly workersDirRelPath?: string | undefined;
  readonly collabRelPath?: string | undefined;
  readonly advisorRelPath?: string | undefined;
  readonly hostStateDir?: string | undefined;
  readonly bindingRelPath?: string | undefined;
  readonly terminalId?: string | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
}

export interface DashboardSnapshot {
  readonly v: 1;
  readonly sourceId: string;
  readonly sessionId: string | null;
  readonly selectedLeafId: string;
  readonly branchEntryIds: readonly string[];
  readonly todo: TodoProjection;
  readonly dag: DagProjection;
  readonly workers: WorkersProjection;
  readonly collab: CollabProjection;
  readonly revision: number;
  readonly capturedAt: number;
  readonly bindingError?: string;
}

export interface DashboardWatcherOptions {
  readonly target: DashboardProjectionTarget;
  readonly coalesceMs?: number | undefined;
  readonly reconcileMs?: number | undefined;
  readonly clock?: DashboardClock | undefined;
  readonly watchDir?: WatchDirFactory | undefined;
  readonly onSnapshot?: ((snapshot: DashboardSnapshot) => void) | undefined;
  readonly onError?: ((error: Error) => void) | undefined;
}

function listDirJsonRelPaths(
  registry: OmOSourceRegistry,
  sourceId: string,
  dirRelPath: string | undefined,
): readonly string[] {
  if (dirRelPath === undefined) return [];
  const { canonicalPath, relativePath } = registry.resolveWithin(sourceId, dirRelPath);
  if (!existsSync(canonicalPath)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(canonicalPath, { withFileTypes: true })) {
    if (!entry.name.endsWith(".json")) continue;
    const rel = relativePath === "" ? entry.name : `${relativePath}/${entry.name}`;
    try {
      registry.resolveWithin(sourceId, rel);
      results.push(rel);
    } catch (error) {
      if (error instanceof DashboardSourceError && error.code === "EACCES") throw error;
    }
  }
  return results.toSorted();
}

export function projectDashboardSnapshot(
  target: DashboardProjectionTarget,
  options: { readonly revision?: number; readonly now?: number } = {},
): DashboardSnapshot {
  const branchRead = readSessionBranch(
    target.registry.readBytes(target.sourceId, target.sessionRelPath),
    target.selectedLeafId,
  );
  const todoOpts = {
    skippedMalformedLines: branchRead.skippedMalformedLines,
    ...(branchRead.error === undefined ? {} : { error: branchRead.error }),
  };
  const todo = branchRead.ok ? projectTodoBranch(branchRead.branch, todoOpts) : projectTodoBranch([], todoOpts);

  let bindingError: string | undefined;
  if (target.bindingRelPath !== undefined) {
    const binding = discoverBinding(target.registry, {
      sourceId: target.sourceId,
      sessionRelPath: target.sessionRelPath,
      bindingRelPath: target.bindingRelPath,
      selectedLeafId: target.selectedLeafId,
      ...(target.hostStateDir === undefined ? {} : { hostStateDir: target.hostStateDir }),
      ...(target.terminalId === undefined ? {} : { terminalId: target.terminalId }),
      ...(target.env === undefined ? {} : { env: target.env }),
    });
    if (!binding.ok) bindingError = `${binding.code}: ${binding.reason}`;
  }

  const sessionId = branchRead.sessionId;
  const dagRelPaths = [
    ...(target.dagRelPaths ?? []),
    ...listDirJsonRelPaths(target.registry, target.sourceId, target.dagDirRelPath),
  ];
  const workerRelPaths = [
    ...(target.workerRelPaths ?? []),
    ...listDirJsonRelPaths(target.registry, target.sourceId, target.workersDirRelPath),
  ];
  const dag =
    sessionId === null
      ? projectDagCheckpoints([], "")
      : readDagProjection({ registry: target.registry, sourceId: target.sourceId, relPaths: dagRelPaths, sessionId });
  const workers =
    sessionId === null
      ? projectWorkers([], "")
      : readWorkersProjection({
          registry: target.registry,
          sourceId: target.sourceId,
          relPaths: workerRelPaths,
          sessionId,
        });
  const collab =
    sessionId === null || !branchRead.ok
      ? projectCollabBytes({
          scope: { sessionId: sessionId ?? "", selectedLeafId: target.selectedLeafId, branchEntryIds: [] },
        })
      : readCollabProjection({
          registry: target.registry,
          sourceId: target.sourceId,
          activityRelPath: target.collabRelPath,
          advisorRelPath: target.advisorRelPath,
          scope: { sessionId, selectedLeafId: target.selectedLeafId, branchEntryIds: branchRead.branchEntryIds },
        });

  return {
    v: 1,
    sourceId: target.sourceId,
    sessionId,
    selectedLeafId: target.selectedLeafId,
    branchEntryIds: branchRead.branchEntryIds,
    todo,
    dag,
    workers,
    collab,
    revision: options.revision ?? 1,
    capturedAt: options.now ?? Date.now(),
    ...(bindingError === undefined ? {} : { bindingError }),
  };
}

export function createDashboardProjectionWatcher(options: DashboardWatcherOptions): DashboardProjectionWatcher {
  return startSharedDashboardWatcher({
    ...options,
    projectSnapshot: projectDashboardSnapshot,
  });
}
