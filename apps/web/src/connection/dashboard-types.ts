export type DashboardTodoStatus = "pending" | "in_progress" | "completed" | "abandoned";
export type DashboardTodoAvailability = "waiting" | "empty" | "current";

export interface DashboardTodoTask {
  readonly content: string;
  readonly status: DashboardTodoStatus;
}

export interface DashboardTodoPhase {
  readonly name: string;
  readonly tasks: readonly DashboardTodoTask[];
}

export interface DashboardTodoAsk {
  readonly entryId: string;
  readonly text: string;
  readonly capturedAt: number;
}

export interface DashboardTodoCounts {
  readonly total: number;
  readonly closed: number;
  readonly open: number;
  readonly completed: number;
  readonly dropped: number;
  readonly inProgress: number;
  readonly pending: number;
}

export interface DashboardTodoPhaseSummary {
  readonly key: string;
  readonly phaseIndex: number;
  readonly taskKeys: readonly string[];
  readonly counts: DashboardTodoCounts;
}

export interface DashboardTodoTarget {
  readonly phaseIndex: number;
  readonly taskIndex: number;
  readonly phaseName: string;
  readonly key: string;
  readonly content: string;
  readonly status: DashboardTodoStatus;
}

export interface DashboardTodoProjection {
  readonly availability: DashboardTodoAvailability;
  readonly phases: readonly DashboardTodoPhase[];
  readonly ask: DashboardTodoAsk | null;
  readonly sourceEntryId: string | null;
  readonly counts: DashboardTodoCounts;
  readonly phaseSummaries: readonly DashboardTodoPhaseSummary[];
  readonly target: DashboardTodoTarget | null;
  readonly skippedMalformedLines: number;
  readonly error?: string;
}

export type DashboardDagState =
  | "pending"
  | "blocked"
  | "scheduled"
  | "running"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled"
  | "skipped";

export interface DashboardDagNode {
  readonly id: string;
  readonly label: string;
  readonly state: DashboardDagState;
  readonly attempt: number;
  readonly taskId?: string;
  readonly error?: string;
}

export interface DashboardDagEdge {
  readonly from: string;
  readonly to: string;
}

export interface DashboardDagRunProjection {
  readonly runId: string;
  readonly runKey: string;
  readonly name: string;
  readonly status: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly nodes: readonly DashboardDagNode[];
  readonly edges: readonly DashboardDagEdge[];
  readonly layers: readonly (readonly DashboardDagNode[])[];
  readonly cycleIsolated: boolean;
  readonly error?: string;
}

export interface DashboardDagProjection {
  readonly runs: readonly DashboardDagRunProjection[];
  readonly limited: boolean;
  readonly skippedMalformedFiles: number;
  readonly skippedForeignRuns: number;
  readonly skippedUnsupportedSchema: number;
}

export interface DashboardWorkerDto {
  readonly id: string;
  readonly parentTaskId?: string;
  readonly parentSessionId: string;
  readonly childSessionId?: string;
  readonly description?: string;
  readonly agent?: string;
  readonly model?: string;
  readonly reasoningEffort?: string;
  readonly status: string;
  readonly createdAt?: string;
  readonly startedAt?: string;
  readonly completedAt?: string;
  readonly updatedAt?: string;
  readonly progress?: string;
  readonly turns?: number;
  readonly toolCalls?: number;
}

export interface DashboardWorkersProjection {
  readonly workers: readonly DashboardWorkerDto[];
  readonly limited: boolean;
  readonly skippedMalformedFiles: number;
}

export type DashboardActivityKind = "ask" | "notify" | "inspect" | "repair" | "advisor" | "status";

export interface DashboardActivityCard {
  readonly id: string | undefined;
  readonly kind: DashboardActivityKind;
  readonly entryId: string | undefined;
  readonly leafId: string | undefined;
  readonly summary: string;
  readonly ok: boolean | null;
  readonly reply: {
    readonly summary: string;
    readonly ok: boolean | null;
    readonly latencyMs: number | null;
  } | null;
}

export type DashboardAdvisorState = "none" | "on" | "off";

export interface DashboardAdvisorSummary {
  readonly state: DashboardAdvisorState;
  readonly jobId: string | null;
  readonly consults: number;
  readonly stops: number;
  readonly lastAt: string | null;
  readonly limited: boolean;
}

export interface DashboardCollabProjection {
  readonly cards: readonly DashboardActivityCard[];
  readonly advisor: DashboardAdvisorSummary;
  readonly limited: boolean;
  readonly totalMatched: number;
  readonly skippedMalformedLines: number;
}

export interface DashboardSnapshot {
  readonly v: 1;
  readonly sourceId: string;
  readonly sessionId: string | null;
  readonly selectedLeafId: string;
  readonly branchEntryIds: readonly string[];
  readonly todo: DashboardTodoProjection;
  readonly dag: DashboardDagProjection;
  readonly workers: DashboardWorkersProjection;
  readonly collab: DashboardCollabProjection;
  readonly revision: number;
  readonly capturedAt: number;
  readonly bindingError?: string;
}

export interface DashboardSubscribeTarget {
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
