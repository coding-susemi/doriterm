import type { Terminal } from "@doriface/protocol";
import type { DashboardStateV1 } from "@doriface/protocol/panels";
import type {
  DashboardActivityCard,
  DashboardDagNode,
  DashboardDagRunProjection,
  DashboardTodoPhase,
  DashboardWorkerDto,
} from "../connection/dashboard-types.ts";
import { guardedLocalStorage, type StorageLike } from "../storage/guarded.ts";
import { machineOf } from "../workspace/model.ts";

export type DashboardRole = "todo" | "collab" | "workers" | "dag";

export const DASHBOARD_ROLES: readonly DashboardRole[] = ["todo", "collab", "workers", "dag"] as const;

export interface DashboardScrollAnchors {
  readonly todo: number;
  readonly collab: number;
  readonly workers: number;
  readonly dag: number;
}

export interface DashboardDevicePrefs {
  readonly follow: boolean;
  readonly filter: string;
  readonly activeRole: DashboardRole;
  readonly completedExpanded: boolean;
  readonly scrollAnchors: DashboardScrollAnchors;
}

export const DEFAULT_DASHBOARD_DEVICE_PREFS: DashboardDevicePrefs = {
  follow: true,
  filter: "",
  activeRole: "todo",
  completedExpanded: true,
  scrollAnchors: { todo: 0, collab: 0, workers: 0, dag: 0 },
};

const PREF_PREFIX = "doriface.dashboard.device.v1:";

export function dashboardDeviceStorageKey(
  binding: Pick<DashboardStateV1, "sourceCoreId" | "sourceId" | "sessionId" | "on">,
): string {
  const machine = binding.on ?? "";
  return `${PREF_PREFIX}${binding.sourceCoreId}:${binding.sourceId}:${binding.sessionId}:${machine}`;
}

function isRole(value: unknown): value is DashboardRole {
  return value === "todo" || value === "collab" || value === "workers" || value === "dag";
}

function nonNegativeNum(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

export function normalizeNfcQuery(input: string): string {
  return input.normalize("NFC");
}

export function loadDashboardDevicePrefs(
  binding: Pick<DashboardStateV1, "sourceCoreId" | "sourceId" | "sessionId" | "on">,
  storage: StorageLike = guardedLocalStorage(),
): DashboardDevicePrefs {
  const key = dashboardDeviceStorageKey(binding);
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage.getItem(key) ?? "null");
  } catch {
    parsed = null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return DEFAULT_DASHBOARD_DEVICE_PREFS;
  }
  const follow = Reflect.get(parsed, "follow");
  const filter = Reflect.get(parsed, "filter");
  const activeRole = Reflect.get(parsed, "activeRole");
  const completedExpanded = Reflect.get(parsed, "completedExpanded");
  const anchors = Reflect.get(parsed, "scrollAnchors");
  const anchorObj = typeof anchors === "object" && anchors !== null && !Array.isArray(anchors) ? anchors : null;
  return {
    follow: typeof follow === "boolean" ? follow : DEFAULT_DASHBOARD_DEVICE_PREFS.follow,
    filter: typeof filter === "string" ? normalizeNfcQuery(filter) : "",
    activeRole: isRole(activeRole) ? activeRole : "todo",
    completedExpanded:
      typeof completedExpanded === "boolean" ? completedExpanded : DEFAULT_DASHBOARD_DEVICE_PREFS.completedExpanded,
    scrollAnchors: {
      todo: anchorObj === null ? 0 : nonNegativeNum(Reflect.get(anchorObj, "todo")),
      collab: anchorObj === null ? 0 : nonNegativeNum(Reflect.get(anchorObj, "collab")),
      workers: anchorObj === null ? 0 : nonNegativeNum(Reflect.get(anchorObj, "workers")),
      dag: anchorObj === null ? 0 : nonNegativeNum(Reflect.get(anchorObj, "dag")),
    },
  };
}

export function saveDashboardDevicePrefs(
  binding: Pick<DashboardStateV1, "sourceCoreId" | "sourceId" | "sessionId" | "on">,
  prefs: DashboardDevicePrefs,
  storage: StorageLike = guardedLocalStorage(),
): void {
  const normalized: DashboardDevicePrefs = {
    ...prefs,
    filter: normalizeNfcQuery(prefs.filter),
  };
  storage.setItem(dashboardDeviceStorageKey(binding), JSON.stringify(normalized));
}

function normalizedNeedle(query: string): string {
  return query.trim().normalize("NFC").toLocaleLowerCase();
}

function matchesNfc(needle: string, ...fields: readonly (string | undefined)[]): boolean {
  if (needle === "") return true;
  return fields.some((field) => field !== undefined && field.normalize("NFC").toLocaleLowerCase().includes(needle));
}

export function filterTodoPhases(phases: readonly DashboardTodoPhase[], query: string): readonly DashboardTodoPhase[] {
  const needle = normalizedNeedle(query);
  if (needle === "") return phases;
  const filtered: DashboardTodoPhase[] = [];
  for (const phase of phases) {
    if (matchesNfc(needle, phase.name)) {
      filtered.push(phase);
      continue;
    }
    const matchingTasks = phase.tasks.filter((task) => matchesNfc(needle, task.content, task.status));
    if (matchingTasks.length > 0) {
      filtered.push({ name: phase.name, tasks: matchingTasks });
    }
  }
  return filtered;
}

export function filterCollabCards(
  cards: readonly DashboardActivityCard[],
  query: string,
): readonly DashboardActivityCard[] {
  const needle = normalizedNeedle(query);
  if (needle === "") return cards;
  return cards.filter((card) => matchesNfc(needle, card.id, card.kind, card.summary, card.reply?.summary));
}

export interface WorkerTreeNode {
  readonly worker: DashboardWorkerDto;
  readonly depth: number;
  readonly matchedDirect: boolean;
}

export function buildFilteredWorkerTree(
  workers: readonly DashboardWorkerDto[],
  query: string,
): readonly WorkerTreeNode[] {
  const needle = normalizedNeedle(query);
  const byId = new Map(workers.map((worker) => [worker.id, worker]));
  const directMatches = new Set<string>();
  const kept = new Set<string>();

  for (const worker of workers) {
    const matched = matchesNfc(
      needle,
      worker.id,
      worker.description,
      worker.agent,
      worker.model,
      worker.status,
      worker.progress,
    );
    if (!matched) continue;
    directMatches.add(worker.id);
    let cursor: DashboardWorkerDto | undefined = worker;
    const seen = new Set<string>();
    while (cursor !== undefined && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      kept.add(cursor.id);
      cursor = cursor.parentTaskId === undefined ? undefined : byId.get(cursor.parentTaskId);
    }
  }

  const childrenByParent = new Map<string | null, DashboardWorkerDto[]>();
  for (const worker of workers) {
    if (!kept.has(worker.id)) continue;
    const parentKey = worker.parentTaskId !== undefined && kept.has(worker.parentTaskId) ? worker.parentTaskId : null;
    const list = childrenByParent.get(parentKey) ?? [];
    list.push(worker);
    childrenByParent.set(parentKey, list);
  }

  const ordered: WorkerTreeNode[] = [];
  const visit = (parentId: string | null, depth: number, visited: Set<string>): void => {
    for (const child of childrenByParent.get(parentId) ?? []) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      ordered.push({
        worker: child,
        depth,
        matchedDirect: needle !== "" && directMatches.has(child.id),
      });
      visit(child.id, depth + 1, visited);
    }
  };
  visit(null, 0, new Set<string>());
  return ordered;
}

export function filterDagRuns(
  runs: readonly DashboardDagRunProjection[],
  query: string,
): readonly DashboardDagRunProjection[] {
  const needle = normalizedNeedle(query);
  if (needle === "") return runs;
  const filtered: DashboardDagRunProjection[] = [];
  for (const run of runs) {
    if (matchesNfc(needle, run.runId, run.runKey, run.name, run.status)) {
      filtered.push(run);
      continue;
    }
    const matchedIds = run.nodes
      .filter((node) => matchesNfc(needle, node.id, node.label, node.state, node.taskId, node.error))
      .map((node) => node.id);
    if (matchedIds.length === 0) continue;
    const keepIds = new Set<string>(matchedIds);
    const parentsOf = new Map<string, string[]>();
    for (const edge of run.edges) {
      const list = parentsOf.get(edge.to) ?? [];
      list.push(edge.from);
      parentsOf.set(edge.to, list);
    }
    const stack = [...matchedIds];
    while (stack.length > 0) {
      const id = stack.pop();
      if (id === undefined) continue;
      for (const parentId of parentsOf.get(id) ?? []) {
        if (keepIds.has(parentId)) continue;
        keepIds.add(parentId);
        stack.push(parentId);
      }
    }
    const nodes = run.nodes.filter((node) => keepIds.has(node.id));
    const edges = run.edges.filter((edge) => keepIds.has(edge.from) && keepIds.has(edge.to));
    const layers = run.layers
      .map((layer): readonly DashboardDagNode[] => layer.filter((node) => keepIds.has(node.id)))
      .filter((layer) => layer.length > 0);
    filtered.push({ ...run, nodes, edges, layers });
  }
  return filtered;
}

export type TerminalActionValidation =
  | { readonly ok: true; readonly address: string }
  | { readonly ok: false; readonly reasonKey: "error.terminalUnavailable" };

export function validateOwnedTerminal(
  address: string | null | undefined,
  options: {
    readonly liveTerminals: readonly Terminal[];
    readonly expectedMachine?: string | null | undefined;
  },
): TerminalActionValidation {
  if (typeof address !== "string" || address.trim() === "") {
    return { ok: false, reasonKey: "error.terminalUnavailable" };
  }
  const found = options.liveTerminals.find((term) => term.address === address && term.state === "live");
  if (found === undefined) {
    return { ok: false, reasonKey: "error.terminalUnavailable" };
  }
  if (options.expectedMachine !== undefined && options.expectedMachine !== null) {
    const ownerMachine = machineOf(found.address) ?? "";
    if (ownerMachine !== options.expectedMachine) {
      return { ok: false, reasonKey: "error.terminalUnavailable" };
    }
  }
  return { ok: true, address: found.address };
}
