import { existsSync, readdirSync, statSync } from "node:fs";
import { discoverBinding } from "./binding.ts";
import { type CollabProjection, projectCollabBytes, readCollabProjection } from "./collab.ts";
import { type DagProjection, projectDagCheckpoints, readDagProjection } from "./dag.ts";
import { LATEST_LEAF_ID, readSessionBranch } from "./session-branch.ts";
import { sessionCursor } from "./session-cursor.ts";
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
  options: {
    readonly revision?: number;
    readonly now?: number;
    readonly session?: ReturnType<typeof sessionCursor>;
  } = {},
): DashboardSnapshot {
  const branchRead = options.session
    ? options.session(target)
    : readSessionBranch(target.registry.readBytes(target.sourceId, target.sessionRelPath), target.selectedLeafId);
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

function optionalFileRelPath(registry: OmOSourceRegistry, sourceId: string, relPath: string): string | undefined {
  try {
    const { canonicalPath, relativePath } = registry.resolveWithin(sourceId, relPath);
    return existsSync(canonicalPath) && statSync(canonicalPath).isFile() ? relativePath : undefined;
  } catch (error) {
    if (error instanceof DashboardSourceError && error.code === "EACCES") throw error;
    return undefined;
  }
}

function optionalDirRelPath(registry: OmOSourceRegistry, sourceId: string, relPath: string): string | undefined {
  try {
    const { canonicalPath, relativePath } = registry.resolveWithin(sourceId, relPath);
    return existsSync(canonicalPath) && statSync(canonicalPath).isDirectory() ? relativePath : undefined;
  } catch (error) {
    if (error instanceof DashboardSourceError && error.code === "EACCES") throw error;
    return undefined;
  }
}

function findSessionRelPath(registry: OmOSourceRegistry, sourceId: string, sessionId: string): string {
  const { canonicalPath: sessionsRoot } = registry.resolveWithin(sourceId, "sessions");
  if (!existsSync(sessionsRoot) || !statSync(sessionsRoot).isDirectory()) {
    throw new DashboardSourceError("ENOENT", `sessions directory missing inside OmO root (${sourceId})`, {
      sourceId,
      path: "sessions",
    });
  }
  const suffix = `_${sessionId}.jsonl`;
  const exact = `${sessionId}.jsonl`;
  const candidates: { readonly rel: string; readonly mtimeMs: number }[] = [];
  const visitDir = (relDir: string, depth: number): void => {
    const { canonicalPath } = registry.resolveWithin(sourceId, relDir);
    for (const entry of readdirSync(canonicalPath, { withFileTypes: true })) {
      const rel = `${relDir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (depth < 2) visitDir(rel, depth + 1);
        continue;
      }
      if (!entry.name.endsWith(".jsonl")) continue;
      if (entry.name !== exact && !entry.name.endsWith(suffix)) continue;
      const checked = registry.resolveWithin(sourceId, rel);
      const stat = statSync(checked.canonicalPath);
      if (stat.isFile()) candidates.push({ rel: checked.relativePath, mtimeMs: stat.mtimeMs });
    }
  };
  visitDir("sessions", 0);
  if (candidates.length === 0) {
    throw new DashboardSourceError("ENOENT", `session file for ${sessionId} not found inside OmO root (${sourceId})`, {
      sourceId,
      path: `sessions/*/${exact}`,
    });
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs || b.rel.localeCompare(a.rel));
  const best = candidates[0];
  if (best === undefined) {
    throw new DashboardSourceError("ENOENT", `session file for ${sessionId} not found`, { sourceId });
  }
  return best.rel;
}

export interface ResolveDashboardTargetInput {
  readonly sourceId: string;
  readonly sessionId?: string | undefined;
  readonly sessionRelPath?: string | undefined;
  readonly selectedLeafId?: string | undefined;
  readonly dagRelPaths?: readonly string[] | undefined;
  readonly dagDirRelPath?: string | undefined;
  readonly workerRelPaths?: readonly string[] | undefined;
  readonly workersDirRelPath?: string | undefined;
  readonly collabRelPath?: string | undefined;
  readonly advisorRelPath?: string | undefined;
}

export function resolveDashboardTarget(
  registry: OmOSourceRegistry,
  input: ResolveDashboardTargetInput,
): DashboardProjectionTarget {
  registry.requireSource(input.sourceId);
  const sessionRelPath =
    input.sessionRelPath !== undefined && input.sessionRelPath !== ""
      ? input.sessionRelPath
      : input.sessionId !== undefined && input.sessionId !== ""
        ? findSessionRelPath(registry, input.sourceId, input.sessionId)
        : (() => {
            throw new DashboardSourceError("INVALID_PATH", "subscribe requires sessionRelPath or sessionId", {
              sourceId: input.sourceId,
            });
          })();
  const selectedLeafId =
    input.selectedLeafId !== undefined && input.selectedLeafId !== "" ? input.selectedLeafId : LATEST_LEAF_ID;
  const dagDirRelPath = input.dagDirRelPath ?? optionalDirRelPath(registry, input.sourceId, "dag");
  const workersDirRelPath = input.workersDirRelPath ?? optionalDirRelPath(registry, input.sourceId, "workers");
  const collabRelPath =
    input.collabRelPath ?? optionalFileRelPath(registry, input.sourceId, "coordination-activity.jsonl");
  const advisorRelPath =
    input.advisorRelPath ?? optionalFileRelPath(registry, input.sourceId, "oracle-advisor/events.jsonl");
  return {
    registry,
    sourceId: input.sourceId,
    sessionRelPath,
    selectedLeafId,
    dagRelPaths: input.dagRelPaths,
    dagDirRelPath,
    workerRelPaths: input.workerRelPaths,
    workersDirRelPath,
    collabRelPath,
    advisorRelPath,
  };
}

export function createDashboardProjectionWatcher(options: DashboardWatcherOptions): DashboardProjectionWatcher {
  const session = sessionCursor();
  return startSharedDashboardWatcher({
    ...options,
    projectSnapshot: (target, clock) => projectDashboardSnapshot(target, { ...clock, session }),
  });
}
