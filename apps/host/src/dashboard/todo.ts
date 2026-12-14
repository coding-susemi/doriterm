import { isRecord } from "../state/files.ts";
import type { SessionEntry } from "../testing/omo-fixtures.ts";
import { readSessionBranch, type SessionBranchRead } from "./session-branch.ts";
import type { OmOSourceRegistry } from "./sources.ts";

export { readSessionBranch, type SessionBranchRead };
export type TodoStatus = "pending" | "in_progress" | "completed" | "abandoned";
export type TodoAvailability = "waiting" | "empty" | "current";

export interface TodoTask {
  readonly content: string;
  readonly status: TodoStatus;
}

export interface TodoPhase {
  readonly name: string;
  readonly tasks: readonly TodoTask[];
}

export interface TodoAsk {
  readonly entryId: string;
  readonly text: string;
  readonly capturedAt: number;
}

export interface TodoCounts {
  readonly total: number;
  readonly closed: number;
  readonly open: number;
  readonly completed: number;
  readonly dropped: number;
  readonly inProgress: number;
  readonly pending: number;
}

export interface TodoPhaseSummary {
  readonly key: string;
  readonly phaseIndex: number;
  readonly taskKeys: readonly string[];
  readonly counts: TodoCounts;
}

export interface TodoTarget {
  readonly phaseIndex: number;
  readonly taskIndex: number;
  readonly phaseName: string;
  readonly key: string;
  readonly content: string;
  readonly status: TodoStatus;
}

export interface TodoProjection {
  readonly availability: TodoAvailability;
  readonly phases: readonly TodoPhase[];
  readonly ask: TodoAsk | null;
  readonly sourceEntryId: string | null;
  readonly counts: TodoCounts;
  readonly phaseSummaries: readonly TodoPhaseSummary[];
  readonly target: TodoTarget | null;
  readonly skippedMalformedLines: number;
  readonly error?: string;
}

const VALID_STATUSES = new Set<string>(["pending", "in_progress", "completed", "abandoned"]);

function parseTaskStatus(rawStatus: unknown, phased: boolean): TodoStatus | undefined {
  if (rawStatus === "cancelled") return "abandoned";
  if (typeof rawStatus === "string" && VALID_STATUSES.has(rawStatus)) return rawStatus as TodoStatus;
  return phased ? undefined : "pending";
}

function parseAsk(rawAsk: unknown): TodoAsk | null {
  if (!isRecord(rawAsk)) return null;
  const { entryId, text, capturedAt } = rawAsk;
  if (
    typeof entryId !== "string" ||
    typeof text !== "string" ||
    typeof capturedAt !== "number" ||
    !Number.isFinite(capturedAt)
  ) {
    return null;
  }
  return { entryId, text, capturedAt };
}

function parseTodoPayload(
  value: unknown,
): { readonly phases: readonly TodoPhase[]; readonly ask: TodoAsk | null } | null {
  if (!isRecord(value)) return null;
  const phased = value["schema"] === "v2" || Array.isArray(value["phases"]);
  const source: unknown = phased
    ? value["phases"]
    : Array.isArray(value["todos"])
      ? [{ name: "Tasks", tasks: value["todos"] }]
      : undefined;
  if (!Array.isArray(source)) return null;
  const phases: TodoPhase[] = [];
  for (const rawPhase of source) {
    if (!isRecord(rawPhase) || typeof rawPhase["name"] !== "string" || !Array.isArray(rawPhase["tasks"])) return null;
    const tasks: TodoTask[] = [];
    for (const rawTask of rawPhase["tasks"]) {
      if (!isRecord(rawTask) || typeof rawTask["content"] !== "string") return null;
      const status = parseTaskStatus(rawTask["status"], phased);
      if (status === undefined) return null;
      tasks.push({ content: rawTask["content"], status });
    }
    phases.push({ name: rawPhase["name"], tasks });
  }
  return { phases, ask: parseAsk(value["ask"]) };
}

function countTasks(tasks: readonly TodoTask[]): TodoCounts {
  let completed = 0;
  let dropped = 0;
  let inProgress = 0;
  let pending = 0;
  for (const task of tasks) {
    if (task.status === "completed") completed += 1;
    else if (task.status === "abandoned") dropped += 1;
    else if (task.status === "in_progress") inProgress += 1;
    else pending += 1;
  }
  return {
    total: tasks.length,
    closed: completed + dropped,
    open: inProgress + pending,
    completed,
    dropped,
    inProgress,
    pending,
  };
}

function buildPhaseSummaries(phases: readonly TodoPhase[]): readonly TodoPhaseSummary[] {
  const phaseOcc = new Map<string, number>();
  return phases.map((phase, phaseIndex) => {
    const occ = phaseOcc.get(phase.name) ?? 0;
    phaseOcc.set(phase.name, occ + 1);
    const taskOcc = new Map<string, number>();
    const taskKeys = phase.tasks.map((task) => {
      const tOcc = taskOcc.get(task.content) ?? 0;
      taskOcc.set(task.content, tOcc + 1);
      return JSON.stringify([phase.name, occ, task.content, tOcc]);
    });
    return { key: JSON.stringify([phase.name, occ]), phaseIndex, taskKeys, counts: countTasks(phase.tasks) };
  });
}

function findTarget(phases: readonly TodoPhase[], summaries: readonly TodoPhaseSummary[]): TodoTarget | null {
  for (const wanted of ["in_progress", "pending"] as const) {
    for (const [phaseIndex, phase] of phases.entries()) {
      const taskIndex = phase.tasks.findIndex((task) => task.status === wanted);
      if (taskIndex === -1) continue;
      const task = phase.tasks[taskIndex];
      const key = summaries[phaseIndex]?.taskKeys[taskIndex];
      if (task !== undefined && key !== undefined) {
        return { phaseIndex, taskIndex, phaseName: phase.name, key, content: task.content, status: task.status };
      }
    }
  }
  return null;
}

export function projectTodoBranch(
  branch: readonly SessionEntry[],
  options: { readonly skippedMalformedLines?: number; readonly error?: string } = {},
): TodoProjection {
  let phases: readonly TodoPhase[] = [];
  let ask: TodoAsk | null = null;
  let sourceEntryId: string | null = null;
  let found = false;

  for (const entry of branch) {
    const payload =
      entry.type === "custom" && entry.customType === "senpi.todo-state"
        ? entry.data
        : entry.type === "message" &&
            isRecord(entry.message) &&
            entry.message["role"] === "toolResult" &&
            (entry.message["toolName"] === "todo" || entry.message["toolName"] === "todowrite") &&
            entry.message["isError"] !== true
          ? entry.message["details"]
          : undefined;
    const parsed = parseTodoPayload(payload);
    if (parsed === null) continue;
    phases = parsed.phases;
    ask = parsed.ask;
    sourceEntryId = entry.id;
    found = true;
  }

  const phaseSummaries = buildPhaseSummaries(phases);
  const counts = countTasks(phases.flatMap((phase) => phase.tasks));
  const availability: TodoAvailability = !found ? "waiting" : counts.total === 0 ? "empty" : "current";
  return {
    availability,
    phases,
    ask,
    sourceEntryId,
    counts,
    phaseSummaries,
    target: findTarget(phases, phaseSummaries),
    skippedMalformedLines: options.skippedMalformedLines ?? 0,
    ...(options.error === undefined ? {} : { error: options.error }),
  };
}

export function readTodoProjection(params: {
  readonly registry: OmOSourceRegistry;
  readonly sourceId: string;
  readonly sessionRelPath: string;
  readonly selectedLeafId: string;
  readonly maxBytes?: number;
}): TodoProjection {
  const bytes = params.registry.readBytes(params.sourceId, params.sessionRelPath, params.maxBytes);
  const read = readSessionBranch(bytes, params.selectedLeafId);
  if (!read.ok) {
    return projectTodoBranch([], {
      skippedMalformedLines: read.skippedMalformedLines,
      ...(read.error === undefined ? {} : { error: read.error }),
    });
  }
  return projectTodoBranch(read.branch, { skippedMalformedLines: read.skippedMalformedLines });
}
