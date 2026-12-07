/**
 * Deterministic, scoped OmO/hc fixtures for the native dashboard work (plan Todo 2, feeding Todos 9-12).
 *
 * The builders model the real read-only shapes without copying a session, transcript, task record or coordination
 * line from a live host:
 *
 * - OmO session JSONL: a session header, then entries chained by `parentId`. A and B share one `sessionId` and one
 *   root-to-fork chain, then diverge into separate leaves, so selecting A can never see B's Todo or activity.
 * - Todo: the `senpi.todo-state` custom entry and the `todo`/`todowrite` tool result the native projection reads,
 *   including a failed result, an empty `phases: []` clear, and a pending ask.
 * - DAG checkpoints: `schemaVersion: 1` run snapshots with nodes/edges, plus a cyclic and a foreign run that a scoped
 *   reader must skip without losing the valid run.
 * - Workers: nested task records (`parent_task_id`/`child_session_id`) whose `spawn_spec`, transcript, reasoning and
 *   output carry a sentinel that an allowlisted projection must never expose.
 * - Coordination: a 64 KiB-tail/200-event activity log with ask/reply joins, leaf attribution and unattributable
 *   sibling-branch events.
 * - Bindings: live, missing, stale and expired sidecars with an hc terminal address.
 *
 * Every value here is synthetic. Nothing writes a source root, starts a process or calls the network.
 */

const FIXTURE_TIMESTAMP = "2026-01-01T00:00:00.000Z";
const FIXTURE_NOW = Date.UTC(2026, 0, 2, 0, 0, 0);

export const SESSION_FIXTURE_ID = "fixture-session-a1b2c3";
export const WORKER_SECRET_SENTINEL = "FIXTURE_SPAWN_SPEC_SENTINEL_DO_NOT_LEAK";
export const ACTIVITY_TAIL_BYTES = 64 * 1024;
export const ACTIVITY_EVENT_CAP = 200;

/** A fixture input is malformed in a way the reader must reject instead of returning a partial session. */
export class OmoFixtureError extends Error {
  override readonly name = "OmoFixtureError";
  readonly path: string;
  readonly line: number | undefined;
  readonly entryId: string | undefined;

  constructor(
    message: string,
    options: { readonly path?: string; readonly line?: number; readonly entryId?: string } = {},
  ) {
    const where = [options.path, options.line === undefined ? undefined : String(options.line)]
      .filter((part): part is string => part !== undefined)
      .join(":");
    super(where === "" ? message : `${where}: ${message}`);
    this.path = options.path ?? "omo-fixture";
    this.line = options.line;
    this.entryId = options.entryId;
  }
}

export interface SessionEntry {
  readonly type: string;
  readonly id: string;
  readonly parentId?: string | null;
  readonly timestamp?: string;
  readonly customType?: string;
  readonly data?: unknown;
  readonly message?: unknown;
  readonly [key: string]: unknown;
}

export interface ParsedSession {
  readonly sessionId: string;
  readonly header: SessionEntry;
  readonly entries: readonly SessionEntry[];
  /** Entries no other entry names as a parent, in file order. */
  readonly leaves: readonly string[];
}

export interface BranchedSessionFixture {
  readonly sessionId: string;
  readonly entries: readonly SessionEntry[];
  readonly jsonl: string;
  readonly branchA: readonly SessionEntry[];
  readonly branchB: readonly SessionEntry[];
  readonly leafA: string;
  readonly leafB: string;
  readonly sharedEntryIds: readonly string[];
}

const encoder = new TextEncoder();

const jsonLine = (value: SessionEntry | Record<string, unknown>): string => JSON.stringify(value);

function completeJsonLines(
  input: string | Uint8Array,
  path: string,
): readonly { readonly text: string; readonly line: number }[] {
  const bytes = typeof input === "string" ? encoder.encode(input) : input;
  const decoded: { text: string; line: number }[] = [];
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let start = 0;
  let line = 1;
  for (let index = 0; index < bytes.length; index += 1) {
    if (bytes[index] !== 0x0a) continue;
    const slice = bytes.subarray(start, index);
    let text: string;
    try {
      text = decoder.decode(slice).replace(/\r$/u, "");
    } catch {
      throw new OmoFixtureError("line is not valid UTF-8", { path, line });
    }
    decoded.push({ text, line });
    line += 1;
    start = index + 1;
  }
  // Bytes after the last newline are a writer's partial append, not an entry: drop them exactly as the host does.
  return decoded;
}

function parseSessionEntries(input: string | Uint8Array, path: string): SessionEntry[] {
  const entries: SessionEntry[] = [];
  for (const line of completeJsonLines(input, path)) {
    if (line.text.trim() === "") continue;
    let value: unknown;
    try {
      value = JSON.parse(line.text);
    } catch {
      throw new OmoFixtureError("line is not JSON", { path, line: line.line });
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new OmoFixtureError("entry is not an object", { path, line: line.line });
    }
    const type = Reflect.get(value, "type");
    const id = Reflect.get(value, "id");
    if (typeof type !== "string" || typeof id !== "string" || id === "") {
      throw new OmoFixtureError("entry has no type or id", { path, line: line.line });
    }
    entries.push(value as SessionEntry);
  }
  return entries;
}

/**
 * Reads complete JSONL lines, drops an unterminated tail line, and rejects a broken parent chain or a cycle with the
 * offending entry id. A partial UTF-8 sequence at the end of the file is part of that tail and is dropped, not decoded
 * as a replacement character.
 */
export function readSessionJsonl(input: string | Uint8Array, path = "session.jsonl"): ParsedSession {
  const entries = parseSessionEntries(input, path);
  const header = entries[0];
  if (header === undefined) throw new OmoFixtureError("session file is empty", { path });
  if (header.type !== "session") throw new OmoFixtureError("first entry is not a session header", { path, line: 1 });

  const byId = new Map<string, SessionEntry>();
  for (const [index, entry] of entries.entries()) {
    if (byId.has(entry.id)) {
      throw new OmoFixtureError(`duplicate entry id ${entry.id}`, { path, line: index + 1, entryId: entry.id });
    }
    byId.set(entry.id, entry);
  }

  for (const [index, entry] of entries.entries()) {
    if (entry.type === "session") continue;
    const parentId = entry.parentId;
    if (parentId === undefined || parentId === null) continue;
    if (typeof parentId !== "string" || !byId.has(parentId)) {
      throw new OmoFixtureError(`entry ${entry.id} names missing parent ${String(parentId)}`, {
        path,
        line: index + 1,
        entryId: entry.id,
      });
    }
  }

  const referenced = new Set<string>();
  for (const entry of entries) if (typeof entry.parentId === "string") referenced.add(entry.parentId);
  const leaves = entries.filter((entry, index) => index > 0 && !referenced.has(entry.id)).map((entry) => entry.id);
  // Every leaf must have a finite, acyclic chain to a root; a cycle hides no leaf, so validate every entry too.
  for (const entry of entries) ancestryOf(entries, entry.id, path);

  return { sessionId: header.id, header, entries, leaves };
}

/** The root-to-leaf ancestry of `leafId`, verified against the entry map; throws on a cycle or missing parent. */
export function ancestryOf(
  entries: readonly SessionEntry[],
  leafId: string,
  path = "session.jsonl",
): readonly SessionEntry[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const chain: SessionEntry[] = [];
  const seen = new Set<string>();
  let current = byId.get(leafId);
  if (current === undefined) throw new OmoFixtureError(`entry ${leafId} does not exist`, { path, entryId: leafId });
  while (true) {
    if (seen.has(current.id)) {
      throw new OmoFixtureError(`entry ancestry cycles at ${current.id}`, { path, entryId: current.id });
    }
    seen.add(current.id);
    chain.push(current);
    if (current.type === "session" || current.parentId === undefined || current.parentId === null) break;
    const parent = byId.get(current.parentId);
    if (parent === undefined) {
      throw new OmoFixtureError(`entry ${current.id} names missing parent ${current.parentId}`, {
        path,
        entryId: current.id,
      });
    }
    current = parent;
  }
  return chain.toReversed();
}

const sessionHeader = (sessionId: string): SessionEntry => ({
  type: "session",
  version: 1,
  id: sessionId,
  timestamp: FIXTURE_TIMESTAMP,
  cwd: "/tmp/omo-fixture",
});

const entry = (
  type: string,
  id: string,
  parentId: string | null,
  extra: Readonly<Record<string, unknown>> = {},
): SessionEntry => ({ type, id, parentId, timestamp: FIXTURE_TIMESTAMP, ...extra });

const message = (id: string, parentId: string | null, role: "user" | "assistant", text: string): SessionEntry =>
  entry("message", id, parentId, { message: { role, content: [{ type: "text", text }] } });

const todoCustomEntry = (id: string, parentId: string | null, data: unknown): SessionEntry =>
  entry("custom", id, parentId, { customType: "senpi.todo-state", data });

const todoResultEntry = (id: string, parentId: string | null, details: unknown, isError = false): SessionEntry =>
  entry("message", id, parentId, {
    message: { role: "toolResult", toolName: "todo", isError, details },
  });

/**
 * Two leaves under one session. The shared chain is header -> root -> user -> fork; branch A has an assistant, a Todo
 * state and a leaf, branch B has its own assistant, Todo state and leaf. A's Todo says "A only", B's says "B only".
 */
export function branchedSessionFixture(sessionId = SESSION_FIXTURE_ID): BranchedSessionFixture {
  const header = sessionHeader(sessionId);
  const root = entry("model_change", "entry-root", null, { modelId: "fixture-model" });
  const user = message("entry-user", "entry-root", "user", "fixture question");
  const fork = entry("custom", "entry-fork", "entry-user", {
    customType: "senpi.branch",
    data: { label: "fork" },
  });
  const aAssistant = message("entry-a-assistant", "entry-fork", "assistant", "branch A");
  const aTodo = todoCustomEntry("entry-a-todo", "entry-a-assistant", {
    schema: "v2",
    phases: [{ name: "A", tasks: [{ content: "A only", status: "in_progress" }] }],
  });
  const aLeaf = entry("custom", "entry-a-leaf", "entry-a-todo", { customType: "fixture.leaf", data: { leaf: "A" } });
  const bAssistant = message("entry-b-assistant", "entry-fork", "assistant", "branch B");
  const bTodo = todoCustomEntry("entry-b-todo", "entry-b-assistant", {
    schema: "v2",
    phases: [{ name: "B", tasks: [{ content: "B only", status: "in_progress" }] }],
  });
  const bLeaf = entry("custom", "entry-b-leaf", "entry-b-todo", { customType: "fixture.leaf", data: { leaf: "B" } });

  const entries = [header, root, user, fork, aAssistant, aTodo, aLeaf, bAssistant, bTodo, bLeaf];
  return {
    sessionId,
    entries,
    jsonl: `${entries.map(jsonLine).join("\n")}\n`,
    branchA: ancestryOf(entries, aLeaf.id),
    branchB: ancestryOf(entries, bLeaf.id),
    leafA: aLeaf.id,
    leafB: bLeaf.id,
    sharedEntryIds: [root.id, user.id, fork.id],
  };
}

export interface PartialUtf8SessionFixture {
  readonly bytes: Uint8Array;
  readonly completeEntries: number;
  readonly expectedText: string;
  readonly droppedEntryId: string;
}

/**
 * A session whose last line is cut inside a multi-byte character and has no newline: the parser keeps the complete
 * Korean line before it and drops the partial one.
 */
export function partialUtf8SessionFixture(): PartialUtf8SessionFixture {
  const sessionId = "fixture-partial-utf8";
  const complete = [
    sessionHeader(sessionId),
    entry("model_change", "entry-root", null, { modelId: "fixture-model" }),
    todoCustomEntry("entry-korean", "entry-root", {
      schema: "v2",
      phases: [{ name: "한국어", tasks: [{ content: "완료된 작업", status: "completed" }] }],
    }),
  ];
  const completeText = `${complete.map(jsonLine).join("\n")}\n`;
  const partialText = `{"type":"custom","id":"entry-partial","parentId":"entry-korean","data":"잘린`;
  const partialBytes = encoder.encode(partialText);
  // Remove the final two bytes: the last Korean character is three UTF-8 bytes, so the line ends mid-sequence.
  const cut = partialBytes.subarray(0, partialBytes.length - 2);
  const bytes = new Uint8Array(encoder.encode(completeText).length + cut.length);
  bytes.set(encoder.encode(completeText), 0);
  bytes.set(cut, encoder.encode(completeText).length);
  return {
    bytes,
    completeEntries: complete.length,
    expectedText: "완료된 작업",
    droppedEntryId: "entry-partial",
  };
}

export interface BrokenSessionFixture {
  readonly jsonl: string;
  readonly entryId: string;
}

/** A child that names a parent absent from the file: the reader must reject it, not return a truncated branch. */
export function brokenAncestrySessionFixture(): BrokenSessionFixture {
  const entries = [
    sessionHeader("fixture-broken-ancestry"),
    entry("model_change", "entry-root", null, { modelId: "fixture-model" }),
    entry("custom", "entry-orphan", "entry-missing", { customType: "fixture.orphan", data: {} }),
  ];
  return { jsonl: `${entries.map(jsonLine).join("\n")}\n`, entryId: "entry-orphan" };
}

/** Two entries naming each other: the reader must reject the cycle, not loop forever. */
export function cyclicAncestrySessionFixture(): BrokenSessionFixture {
  const entries = [
    sessionHeader("fixture-cyclic-ancestry"),
    entry("custom", "entry-cycle-a", "entry-cycle-b", { customType: "fixture.cycle", data: {} }),
    entry("custom", "entry-cycle-b", "entry-cycle-a", { customType: "fixture.cycle", data: {} }),
  ];
  return { jsonl: `${entries.map(jsonLine).join("\n")}\n`, entryId: "entry-cycle-a" };
}

export type TodoStatus = "pending" | "in_progress" | "completed" | "abandoned";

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

export interface TodoExpectation {
  readonly availability: "waiting" | "empty" | "current";
  readonly phases: readonly TodoPhase[];
  readonly ask: TodoAsk | null;
  readonly sourceEntryId: string | null;
  readonly targetContent: string | null;
}

export type TodoScenarioName = "waiting" | "empty" | "current" | "failed-only" | "cleared";

export interface TodoScenario {
  readonly name: TodoScenarioName;
  readonly branch: readonly SessionEntry[];
  readonly expected: TodoExpectation;
}

export const TODO_SCENARIO_NAMES: readonly TodoScenarioName[] = [
  "waiting",
  "empty",
  "current",
  "failed-only",
  "cleared",
];

const ASK: TodoAsk = { entryId: "entry-ask", text: "Which branch should this run on?", capturedAt: 1_767_225_600_000 };

const CURRENT_PHASES: readonly TodoPhase[] = [
  {
    name: "Work",
    tasks: [
      { content: "already done", status: "completed" },
      { content: "in progress now", status: "in_progress" },
    ],
  },
  { name: "Later", tasks: [{ content: "future work", status: "pending" }] },
];

const FAILED_PHASES: readonly TodoPhase[] = [
  { name: "Failed", tasks: [{ content: "FAILED RESULT MUST NOT WIN", status: "in_progress" }] },
];

function scenarioBranch(sessionId: string, leafId: string): readonly SessionEntry[] {
  const header = sessionHeader(sessionId);
  const root = entry("model_change", "entry-root", null, { modelId: "fixture-model" });
  const user = message("entry-user", "entry-root", "user", "todo scenario");
  const leaf = entry("custom", leafId, "entry-user", { customType: "fixture.leaf", data: { scenario: sessionId } });
  return [header, root, user, leaf];
}

function withTodo(sessionId: string, leafId: string, todoEntry: SessionEntry): readonly SessionEntry[] {
  const branch = scenarioBranch(sessionId, leafId);
  const leaf = branch.at(-1);
  if (leaf === undefined) throw new Error("scenario branch has no leaf");
  const rerooted = { ...todoEntry, parentId: leaf.id };
  const tip = entry("custom", `${leafId}-tip`, todoEntry.id, { customType: "fixture.leaf", data: {} });
  return [...branch, rerooted, tip];
}

function waitingScenario(): TodoScenario {
  const branch = scenarioBranch("fixture-todo-waiting", "entry-waiting-leaf");
  return {
    name: "waiting",
    branch,
    expected: { availability: "waiting", phases: [], ask: null, sourceEntryId: null, targetContent: null },
  };
}

function emptyScenario(): TodoScenario {
  const branch = withTodo(
    "fixture-todo-empty",
    "entry-empty-leaf",
    todoCustomEntry("entry-empty-todo", "entry-user", { schema: "v2", phases: [] }),
  );
  return {
    name: "empty",
    branch,
    expected: { availability: "empty", phases: [], ask: null, sourceEntryId: "entry-empty-todo", targetContent: null },
  };
}

function currentScenario(): TodoScenario {
  const branch = withTodo(
    "fixture-todo-current",
    "entry-current-leaf",
    todoResultEntry("entry-current-todo", "entry-user", { phases: CURRENT_PHASES, ask: ASK }),
  );
  return {
    name: "current",
    branch,
    expected: {
      availability: "current",
      phases: CURRENT_PHASES,
      ask: ASK,
      sourceEntryId: "entry-current-todo",
      targetContent: "in progress now",
    },
  };
}

function failedScenario(): TodoScenario {
  const branch = withTodo(
    "fixture-todo-failed",
    "entry-failed-leaf",
    todoResultEntry("entry-valid-todo", "entry-user", { phases: CURRENT_PHASES, ask: ASK }),
  );
  const leaf = branch.at(-1);
  if (leaf === undefined) throw new Error("failed scenario has no leaf");
  const failed = todoResultEntry("entry-failed-todo", leaf.id, { phases: FAILED_PHASES, ask: ASK }, true);
  const tip = entry("custom", "entry-failed-tip", failed.id, { customType: "fixture.leaf", data: {} });
  const withFailed = [...branch, failed, tip];
  return {
    name: "failed-only",
    branch: withFailed,
    expected: {
      availability: "current",
      phases: CURRENT_PHASES,
      ask: ASK,
      sourceEntryId: "entry-valid-todo",
      targetContent: "in progress now",
    },
  };
}

function clearedScenario(): TodoScenario {
  const branch = withTodo(
    "fixture-todo-cleared",
    "entry-cleared-leaf",
    todoResultEntry("entry-before-clear", "entry-user", { phases: CURRENT_PHASES, ask: ASK }),
  );
  const leaf = branch.at(-1);
  if (leaf === undefined) throw new Error("cleared scenario has no leaf");
  const clear = todoCustomEntry("entry-clear", leaf.id, { schema: "v2", phases: [] });
  const tip = entry("custom", "entry-cleared-tip", clear.id, { customType: "fixture.leaf", data: {} });
  return {
    name: "cleared",
    branch: [...branch, clear, tip],
    expected: {
      availability: "empty",
      phases: [],
      ask: null,
      sourceEntryId: "entry-clear",
      targetContent: null,
    },
  };
}

/** The five Todo states the native projection must distinguish, each with its expected snapshot. */
export const TODO_SCENARIOS: Readonly<Record<TodoScenarioName, TodoScenario>> = {
  waiting: waitingScenario(),
  empty: emptyScenario(),
  current: currentScenario(),
  "failed-only": failedScenario(),
  cleared: clearedScenario(),
};

export type DagState =
  | "pending"
  | "blocked"
  | "scheduled"
  | "running"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled"
  | "skipped";

export interface DagNode {
  readonly id: string;
  readonly label: string;
  readonly state: DagState;
  readonly attempt: number;
  readonly taskId?: string;
}

export interface DagEdge {
  readonly from: string;
  readonly to: string;
}

export interface DagCheckpoint {
  readonly schemaVersion: number;
  readonly checkpointSeq: number;
  readonly runId: string;
  readonly runKey: string;
  readonly name: string;
  readonly parentSessionId: string;
  readonly rootSessionId: string;
  readonly status: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly nodes: readonly DagNode[];
  readonly edges: readonly DagEdge[];
}

const dagRun = (
  runId: string,
  parentSessionId: string,
  schemaVersion: number,
  nodes: readonly DagNode[],
  edges: readonly DagEdge[],
  checkpointSeq: number,
): DagCheckpoint => ({
  schemaVersion,
  checkpointSeq,
  runId,
  runKey: runId,
  name: `fixture ${runId}`,
  parentSessionId,
  rootSessionId: parentSessionId,
  status: "running",
  createdAt: FIXTURE_TIMESTAMP,
  updatedAt: FIXTURE_TIMESTAMP,
  nodes,
  edges,
});

export interface DagSnapshotFixture {
  readonly sessionId: string;
  readonly validRunId: string;
  readonly cycleRunId: string;
  readonly foreignRunId: string;
  readonly wrongVersionRunId: string;
  readonly checkpoints: readonly DagCheckpoint[];
}

/**
 * Four checkpoints a scoped reader sees at once: one valid run, one cycle (a reader isolates it and keeps the valid
 * run), one run owned by another session, and one with a newer schema version.
 */
export function dagSnapshotFixture(sessionId = "fixture-dag-session"): DagSnapshotFixture {
  const valid = dagRun(
    "dag_fixture_valid",
    sessionId,
    1,
    [
      { id: "plan", label: "Plan", state: "completed", attempt: 1, taskId: "st_fixture_plan" },
      { id: "build", label: "Build", state: "running", attempt: 1, taskId: "st_fixture_build" },
      { id: "test", label: "Test", state: "pending", attempt: 0 },
    ],
    [
      { from: "plan", to: "build" },
      { from: "build", to: "test" },
    ],
    1,
  );
  const cycle = dagRun(
    "dag_fixture_cycle",
    sessionId,
    1,
    [
      { id: "a", label: "A", state: "running", attempt: 1 },
      { id: "b", label: "B", state: "pending", attempt: 0 },
      { id: "c", label: "C", state: "pending", attempt: 0 },
    ],
    [
      { from: "a", to: "b" },
      { from: "b", to: "c" },
      { from: "c", to: "a" },
    ],
    2,
  );
  const foreign = dagRun(
    "dag_fixture_foreign",
    "fixture-other-session",
    1,
    [{ id: "other", label: "Other", state: "completed", attempt: 1 }],
    [],
    3,
  );
  const wrongVersion = dagRun(
    "dag_fixture_v2",
    sessionId,
    2,
    [{ id: "future", label: "Future", state: "pending", attempt: 0 }],
    [],
    4,
  );
  return {
    sessionId,
    validRunId: valid.runId,
    cycleRunId: cycle.runId,
    foreignRunId: foreign.runId,
    wrongVersionRunId: wrongVersion.runId,
    checkpoints: [valid, cycle, foreign, wrongVersion],
  };
}

export interface WorkerTaskRecord {
  readonly task_id: string;
  readonly parent_session_id: string;
  readonly child_session_id?: string;
  readonly parent_task_id?: string;
  readonly description: string;
  readonly agent_type: string;
  readonly status: string;
  readonly created_at: string;
  readonly updated_at: string;
  readonly terminal_at?: string;
  readonly spawn_spec: Readonly<Record<string, unknown>>;
  readonly output: string;
  readonly final_response: string;
  readonly reasoning: string;
  readonly transcript: readonly string[];
}

export interface WorkerTreeFixture {
  readonly rootSessionId: string;
  readonly childSessionId: string;
  readonly grandchildSessionId: string;
  readonly records: readonly WorkerTaskRecord[];
  readonly rootTaskId: string;
  readonly childTaskId: string;
  readonly grandchildTaskId: string;
}

const workerRecord = (
  value: Omit<WorkerTaskRecord, "spawn_spec" | "output" | "final_response" | "reasoning" | "transcript"> & {
    readonly secret: string;
  },
): WorkerTaskRecord => {
  const { secret, ...base } = value;
  return {
    ...base,
    spawn_spec: { prompt: secret, spec: { private: secret } },
    output: `${secret}: output must not leak`,
    final_response: `${secret}: final response must not leak`,
    reasoning: `${secret}: reasoning must not leak`,
    transcript: [`${secret}: transcript must not leak`],
  };
};

/** A root session -> child session -> grandchild session task tree, every raw record carrying the secret sentinel. */
export function workerTreeFixture(): WorkerTreeFixture {
  const rootSessionId = "fixture-worker-root";
  const childSessionId = "fixture-worker-child";
  const grandchildSessionId = "fixture-worker-grandchild";
  const rootTaskId = "st_fixture_root";
  const childTaskId = "st_fixture_child";
  const grandchildTaskId = "st_fixture_grand";
  const records: readonly WorkerTaskRecord[] = [
    workerRecord({
      task_id: rootTaskId,
      parent_session_id: rootSessionId,
      child_session_id: childSessionId,
      description: "root worker",
      agent_type: "deep-low",
      status: "running",
      created_at: FIXTURE_TIMESTAMP,
      updated_at: FIXTURE_TIMESTAMP,
      secret: WORKER_SECRET_SENTINEL,
    }),
    workerRecord({
      task_id: childTaskId,
      parent_session_id: childSessionId,
      parent_task_id: rootTaskId,
      child_session_id: grandchildSessionId,
      description: "child worker",
      agent_type: "quick",
      status: "completed",
      created_at: FIXTURE_TIMESTAMP,
      updated_at: FIXTURE_TIMESTAMP,
      terminal_at: FIXTURE_TIMESTAMP,
      secret: WORKER_SECRET_SENTINEL,
    }),
    workerRecord({
      task_id: grandchildTaskId,
      parent_session_id: grandchildSessionId,
      parent_task_id: childTaskId,
      description: "grandchild worker",
      agent_type: "quick",
      status: "failed",
      created_at: FIXTURE_TIMESTAMP,
      updated_at: FIXTURE_TIMESTAMP,
      terminal_at: FIXTURE_TIMESTAMP,
      secret: WORKER_SECRET_SENTINEL,
    }),
  ];
  return {
    rootSessionId,
    childSessionId,
    grandchildSessionId,
    records,
    rootTaskId,
    childTaskId,
    grandchildTaskId,
  };
}

export type ActivityKind = "ask" | "notify" | "inspect" | "repair" | "advisor" | "status";

export interface ActivityEvent {
  readonly v: 1;
  readonly ts: string;
  readonly kind: ActivityKind;
  readonly from: string;
  readonly to: string | null;
  readonly summary: string;
  readonly ok: boolean | null;
  readonly phase?: string;
  readonly id?: string;
  readonly latency_ms?: number;
  readonly session?: string;
  /** Fixture extension: the branch entry this event belongs to, when the producer can name one. */
  readonly entryId?: string;
  /** Fixture extension: the selected leaf of that branch. */
  readonly leafId?: string;
  readonly delivery?: string;
}

export interface CoordinationFixture {
  readonly sessionId: string;
  readonly branchAEntryIds: readonly string[];
  readonly branchBEntryIds: readonly string[];
  readonly leafA: string;
  readonly leafB: string;
  readonly events: readonly ActivityEvent[];
  readonly text: string;
}

export interface ActivityCard {
  readonly id: string | undefined;
  readonly kind: ActivityKind;
  readonly entryId: string | undefined;
  readonly leafId: string | undefined;
  readonly summary: string;
  readonly ok: boolean | null;
  readonly reply: { readonly summary: string; readonly ok: boolean | null; readonly latencyMs: number | null } | null;
}

const ACTIVITY_BASE = Date.UTC(2026, 0, 3, 0, 0, 0);
const activityAt = (index: number): string => new Date(ACTIVITY_BASE + index * 1_000).toISOString();
const activitySummary = (text: string): string => `${text} ${"fixture ".repeat(6)}`.trim().slice(0, 160);

const askPair = (
  index: number,
  id: string,
  entryId: string,
  leafId: string,
  session: string,
  from: string,
): readonly ActivityEvent[] => [
  {
    v: 1,
    ts: activityAt(index),
    kind: "ask",
    from,
    to: "root",
    summary: activitySummary(`[ulwbrain] branch ask ${id}`),
    ok: null,
    phase: "ask",
    id,
    session,
    entryId,
    leafId,
  },
  {
    v: 1,
    ts: activityAt(index + 1),
    kind: "ask",
    from: "root",
    to: from,
    summary: activitySummary(`branch answer ${id}`),
    ok: true,
    phase: "reply",
    id,
    latency_ms: 10 + (index % 40),
    session,
    entryId,
    leafId,
  },
];

/**
 * 359 coordination events: 150 ask/reply pairs on leaf A, 25 on leaf B, one unattributable pair, five foreign-session
 * lines, one session-less line and one orphan reply. The serialized log is over 64 KiB, so the tail reader's byte
 * window is exercised too.
 */
export function coordinationFixture(sessionId = "fixture-coordination-session"): CoordinationFixture {
  const branchAEntryIds = ["entry-root", "entry-fork", "entry-a-assistant", "entry-a-todo", "entry-a-leaf"];
  const branchBEntryIds = ["entry-root", "entry-fork", "entry-b-assistant", "entry-b-todo", "entry-b-leaf"];
  const leafA = "entry-a-leaf";
  const leafB = "entry-b-leaf";
  const events: ActivityEvent[] = [];
  let clock = 0;
  for (let index = 0; index < 150; index += 1) {
    events.push(...askPair(clock, `ask-a-${String(index)}`, "entry-a-todo", leafA, sessionId, "omo-a"));
    clock += 2;
  }
  for (let index = 0; index < 25; index += 1) {
    events.push(...askPair(clock, `ask-b-${String(index)}`, "entry-b-todo", leafB, sessionId, "omo-b"));
    clock += 2;
  }
  events.push(
    {
      v: 1,
      ts: activityAt(clock++),
      kind: "ask",
      from: "omo-unattributed",
      to: "root",
      summary: activitySummary("unattributable ask"),
      ok: null,
      phase: "ask",
      id: "ask-unattributed",
      session: sessionId,
    },
    {
      v: 1,
      ts: activityAt(clock++),
      kind: "ask",
      from: "root",
      to: "omo-unattributed",
      summary: activitySummary("unattributable reply"),
      ok: true,
      phase: "reply",
      id: "ask-unattributed",
      latency_ms: 12,
      session: sessionId,
    },
  );
  for (let index = 0; index < 5; index += 1) {
    events.push({
      v: 1,
      ts: activityAt(clock++),
      kind: "notify",
      from: "other",
      to: "root",
      summary: activitySummary(`foreign session notice ${String(index)}`),
      ok: true,
      session: "fixture-other-session",
      entryId: "entry-a-leaf",
      leafId: leafA,
    });
  }
  events.push({
    v: 1,
    ts: activityAt(clock++),
    kind: "notify",
    from: "other",
    to: "root",
    summary: activitySummary("session-less notice with an entry id"),
    ok: true,
    id: "no-session",
    entryId: "entry-a-leaf",
    leafId: leafA,
  });
  events.push({
    v: 1,
    ts: activityAt(clock++),
    kind: "ask",
    from: "root",
    to: "omo-a",
    summary: activitySummary("orphan reply without an ask"),
    ok: true,
    phase: "reply",
    id: "ask-orphan-reply",
    latency_ms: 9,
    session: sessionId,
    entryId: "entry-a-leaf",
    leafId: leafA,
  });
  return {
    sessionId,
    branchAEntryIds,
    branchBEntryIds,
    leafA,
    leafB,
    events,
    text: `${events.map((event) => JSON.stringify(event)).join("\n")}\n`,
  };
}

const ACTIVITY_KINDS = new Set<ActivityKind>(["ask", "notify", "inspect", "repair", "advisor", "status"]);

const parseActivityEvent = (line: string): ActivityEvent | undefined => {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const v = Reflect.get(value, "v");
  const kind = Reflect.get(value, "kind");
  const ts = Reflect.get(value, "ts");
  const from = Reflect.get(value, "from");
  const summary = Reflect.get(value, "summary");
  if (v !== 1 || typeof kind !== "string" || !ACTIVITY_KINDS.has(kind as ActivityKind)) return undefined;
  if (typeof ts !== "string" || !Number.isFinite(Date.parse(ts))) return undefined;
  if (typeof from !== "string" || typeof summary !== "string") return undefined;
  return value as ActivityEvent;
};

/** Parses complete JSONL lines and skips a corrupt line, as the read-only activity reader does. */
export function readActivityJsonl(input: string | Uint8Array): readonly ActivityEvent[] {
  return completeJsonLines(input, "coordination-activity.jsonl")
    .map((line) => parseActivityEvent(line.text))
    .filter((event): event is ActivityEvent => event !== undefined);
}

/**
 * The last `bytes` of the activity file as complete lines, capped at `max` events: the first line cut by the window
 * and an unterminated last line are dropped, exactly as `coordination/src/activity.mjs` does.
 */
export function tailActivity(
  input: string | Uint8Array,
  options: { readonly bytes?: number; readonly max?: number } = {},
): readonly ActivityEvent[] {
  const bytes = typeof input === "string" ? encoder.encode(input) : input;
  const limit = options.bytes ?? ACTIVITY_TAIL_BYTES;
  const max = options.max ?? ACTIVITY_EVENT_CAP;
  const start = Math.max(0, bytes.length - limit);
  const text = new TextDecoder("utf-8").decode(bytes.subarray(start));
  const lines = text.split("\n");
  if (start > 0) lines.shift();
  lines.pop();
  return lines
    .map((line) => parseActivityEvent(line.replace(/\r$/u, "")))
    .filter((event): event is ActivityEvent => event !== undefined)
    .slice(-max);
}

export interface LeafScope {
  readonly sessionId: string;
  readonly leafId: string;
  readonly entryIds: readonly string[];
}

/**
 * Events that belong to this session and to a verifiable entry on the selected leaf. An event with no `entryId` and
 * no `leafId` is unattributable; one naming a sibling leaf is omitted before any ask/reply join.
 */
export function activityForLeaf(events: readonly ActivityEvent[], scope: LeafScope): readonly ActivityCard[] {
  const entries = new Set(scope.entryIds);
  const attributed = events.filter((event) => {
    if (event.session !== scope.sessionId) return false;
    if (event.entryId !== undefined) return entries.has(event.entryId);
    if (event.leafId !== undefined) return event.leafId === scope.leafId;
    return false;
  });
  return joinActivity(attributed);
}

/** Pairs ask/reply by `id`; a reply whose ask was filtered or absent is never emitted on its own. */
export function joinActivity(events: readonly ActivityEvent[]): readonly ActivityCard[] {
  const replies = new Map<string, ActivityEvent>();
  const asks = new Set<string>();
  for (const event of events) {
    if (event.kind !== "ask" || event.id === undefined) continue;
    if (event.phase === "reply") replies.set(event.id, event);
    else asks.add(event.id);
  }
  const cards: ActivityCard[] = [];
  for (const event of events) {
    if (event.kind === "status") continue;
    if (event.kind === "ask" && event.phase === "reply") continue;
    const reply = event.kind === "ask" && event.id !== undefined ? replies.get(event.id) : undefined;
    cards.push({
      id: event.id,
      kind: event.kind,
      entryId: event.entryId,
      leafId: event.leafId,
      summary: event.summary,
      ok: reply?.ok ?? event.ok,
      reply:
        reply === undefined
          ? null
          : {
              summary: reply.summary,
              ok: reply.ok,
              latencyMs: reply.latency_ms ?? null,
            },
    });
  }
  return cards;
}

export interface HcTerminalAddress {
  readonly coreId: string;
  readonly address: string;
}

export interface SessionBinding {
  readonly v: 1;
  readonly sessionId: string;
  readonly selectedLeafId: string;
  readonly branchEntryIds: readonly string[];
  readonly producerEpoch: number;
  readonly coreId: string;
  readonly hcTerminalAddress: HcTerminalAddress;
  readonly title: string;
  readonly observedAt: string;
  readonly expiresAt: string;
}

export type BindingState = "live" | "missing" | "stale" | "expired";

export interface BindingContext {
  readonly now: number;
  readonly sessionId: string;
  readonly selectedLeafId: string;
  readonly branchEntryIds: readonly string[];
  readonly producerEpoch: number;
}

export interface BindingExpectation {
  readonly state: BindingState;
  readonly usable: boolean;
  readonly reason: string;
  readonly terminalAddress?: HcTerminalAddress;
}

export interface BindingFixture {
  readonly binding: SessionBinding | null;
  readonly context: BindingContext;
  readonly expected: BindingExpectation;
}

const BINDING_SESSION = "fixture-binding-session";
const BINDING_LEAF_A = "entry-a-leaf";
const BINDING_ENTRIES_A = ["entry-root", "entry-fork", "entry-a-assistant", "entry-a-todo", "entry-a-leaf"];
const BINDING_ENTRIES_B = ["entry-root", "entry-fork", "entry-b-assistant", "entry-b-todo", "entry-b-leaf"];
const BINDING_ADDRESS: HcTerminalAddress = { coreId: "fixture-core", address: "t7" };

export function bindingContext(now = FIXTURE_NOW): BindingContext {
  return {
    now,
    sessionId: BINDING_SESSION,
    selectedLeafId: BINDING_LEAF_A,
    branchEntryIds: BINDING_ENTRIES_A,
    producerEpoch: 7,
  };
}

const binding = (overrides: Partial<SessionBinding> = {}): SessionBinding => ({
  v: 1,
  sessionId: BINDING_SESSION,
  selectedLeafId: BINDING_LEAF_A,
  branchEntryIds: BINDING_ENTRIES_A,
  producerEpoch: 7,
  coreId: "fixture-core",
  hcTerminalAddress: BINDING_ADDRESS,
  title: "fixture session",
  observedAt: new Date(FIXTURE_NOW - 1_000).toISOString(),
  expiresAt: new Date(FIXTURE_NOW + 60_000).toISOString(),
  ...overrides,
});

/**
 * The four binding states a dashboard source must degrade through: a usable live sidecar, a missing sidecar, a sidecar
 * for another leaf/epoch, and an expired sidecar. `terminalAddress` is present on every sidecar, but only live exposes it.
 */
export function bindingFixture(state: BindingState, context: BindingContext = bindingContext()): BindingFixture {
  // The expectations are written out rather than computed through classifyBinding, so a fixture cannot agree with a
  // classifier bug by construction.
  if (state === "missing") {
    return { binding: null, context, expected: { state: "missing", usable: false, reason: "no-binding" } };
  }
  if (state === "stale") {
    return {
      binding: binding({ selectedLeafId: "entry-b-leaf", branchEntryIds: BINDING_ENTRIES_B, producerEpoch: 6 }),
      context,
      expected: { state: "stale", usable: false, reason: "leaf-mismatch" },
    };
  }
  if (state === "expired") {
    return {
      binding: binding({ expiresAt: new Date(context.now - 1).toISOString() }),
      context,
      expected: { state: "expired", usable: false, reason: "expired" },
    };
  }
  return {
    binding: binding(),
    context,
    expected: { state: "live", usable: true, reason: "live", terminalAddress: BINDING_ADDRESS },
  };
}

/** Classifies a sidecar against the session/leaf/epoch the host currently serves. Missing is never usable. */
export function classifyBinding(value: SessionBinding | null, context: BindingContext): BindingExpectation {
  if (value === null) return { state: "missing", usable: false, reason: "no-binding" };
  if (Date.parse(value.expiresAt) <= context.now) return { state: "expired", usable: false, reason: "expired" };
  if (value.sessionId !== context.sessionId) return { state: "stale", usable: false, reason: "session-mismatch" };
  if (value.selectedLeafId !== context.selectedLeafId)
    return { state: "stale", usable: false, reason: "leaf-mismatch" };
  if (value.producerEpoch !== context.producerEpoch) return { state: "stale", usable: false, reason: "stale-epoch" };
  const wanted = new Set(context.branchEntryIds);
  if (value.branchEntryIds.length !== wanted.size || value.branchEntryIds.some((id) => !wanted.has(id))) {
    return { state: "stale", usable: false, reason: "branch-mismatch" };
  }
  return {
    state: "live",
    usable: true,
    reason: "live",
    terminalAddress: value.hcTerminalAddress,
  };
}
