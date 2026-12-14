import { isRecord } from "../state/files.ts";
import {
  ACTIVITY_EVENT_CAP,
  ACTIVITY_TAIL_BYTES,
  activityForLeaf,
  type ActivityCard,
  type ActivityEvent,
  type ActivityKind,
} from "../testing/omo-fixtures.ts";
import type { OmOSourceRegistry } from "./sources.ts";

export { ACTIVITY_EVENT_CAP, ACTIVITY_TAIL_BYTES };
export type AdvisorState = "none" | "on" | "off";

export interface AdvisorSummary {
  readonly state: AdvisorState;
  readonly jobId: string | null;
  readonly consults: number;
  readonly stops: number;
  readonly lastAt: string | null;
  readonly limited: boolean;
}

export interface CollabProjection {
  readonly cards: readonly ActivityCard[];
  readonly advisor: AdvisorSummary;
  readonly limited: boolean;
  readonly totalMatched: number;
  readonly skippedMalformedLines: number;
}

export interface CollabScope {
  readonly sessionId: string;
  readonly selectedLeafId: string;
  readonly branchEntryIds: readonly string[];
  readonly tailBytes?: number;
  readonly maxEvents?: number;
}

interface AdvisorRow {
  readonly at: string;
  readonly event: string;
  readonly jobId: string | null;
  readonly session?: string;
  readonly entryId?: string;
  readonly leafId?: string;
}

const VALID_KINDS = new Set<string>(["ask", "notify", "inspect", "repair", "advisor", "status"]);
const MAX_LABEL_LEN = 40;
const MAX_SUMMARY_LEN = 160;
const textDecoder = new TextDecoder("utf-8", { fatal: true });

const isValidLabel = (value: unknown): value is string =>
  typeof value === "string" && value.length >= 1 && value.length <= MAX_LABEL_LEN;

function readTailLines(
  bytes: Uint8Array,
  tailBytes: number,
): { readonly lines: readonly string[]; readonly byteTruncated: boolean; readonly skippedUtf8: number } {
  const start = Math.max(0, bytes.length - tailBytes);
  const byteTruncated = start > 0;
  const slice = bytes.subarray(start);
  const lines: string[] = [];
  let skippedUtf8 = 0;
  let lineStart = 0;
  let droppedFirst = false;

  for (let index = 0; index < slice.length; index += 1) {
    if (slice[index] !== 0x0a) continue;
    const rawLine = slice.subarray(lineStart, index);
    lineStart = index + 1;
    if (byteTruncated && !droppedFirst) {
      droppedFirst = true;
      continue;
    }
    try {
      const text = textDecoder.decode(rawLine).replace(/\r$/u, "");
      if (text !== "") lines.push(text);
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      skippedUtf8 += 1;
    }
  }
  return { lines, byteTruncated, skippedUtf8 };
}

function parseJsonLine(line: string): Readonly<Record<string, unknown>> | null {
  try {
    const parsed: unknown = JSON.parse(line);
    return isRecord(parsed) ? parsed : null;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return null;
  }
}

function parseActivityLine(line: string): ActivityEvent | null {
  const raw = parseJsonLine(line);
  if (raw === null || raw["v"] !== 1) return null;
  const { kind, ts, from, to, summary, ok } = raw;
  if (
    typeof kind !== "string" ||
    !VALID_KINDS.has(kind) ||
    typeof ts !== "string" ||
    !Number.isFinite(Date.parse(ts)) ||
    !isValidLabel(from) ||
    !(to === null || to === undefined || isValidLabel(to)) ||
    typeof summary !== "string" ||
    /[\r\n]/u.test(summary) ||
    !(ok === true || ok === false || ok === null)
  ) {
    return null;
  }
  return {
    ...(raw as unknown as ActivityEvent),
    kind: kind as ActivityKind,
    to: to ?? null,
    summary: summary.slice(0, MAX_SUMMARY_LEN),
  };
}

function parseAdvisorRow(line: string): AdvisorRow | null {
  const raw = parseJsonLine(line);
  if (raw === null) return null;
  const { event, at } = raw;
  if (typeof event !== "string" || typeof at !== "string" || !Number.isFinite(Date.parse(at))) return null;
  const jobId = typeof raw["job_id"] === "string" && raw["job_id"] !== "" ? raw["job_id"] : null;
  const session = typeof raw["session"] === "string" ? raw["session"] : undefined;
  const entryId = typeof raw["entryId"] === "string" ? raw["entryId"] : undefined;
  const leafId = typeof raw["leafId"] === "string" ? raw["leafId"] : undefined;
  return {
    at,
    event,
    jobId,
    ...(session === undefined ? {} : { session }),
    ...(entryId === undefined ? {} : { entryId }),
    ...(leafId === undefined ? {} : { leafId }),
  };
}

function isAdvisorRowInBranch(row: AdvisorRow, scope: CollabScope, entrySet: ReadonlySet<string>): boolean {
  if (row.session !== scope.sessionId) return false;
  if (row.entryId !== undefined) return entrySet.has(row.entryId);
  if (row.leafId !== undefined) return row.leafId === scope.selectedLeafId;
  return false;
}

export function projectAdvisorFromBytes(
  bytes: Uint8Array | undefined,
  scope: CollabScope,
  branchCards: readonly ActivityCard[],
): AdvisorSummary {
  const tailBytes = scope.tailBytes ?? ACTIVITY_TAIL_BYTES;
  const maxEvents = scope.maxEvents ?? ACTIVITY_EVENT_CAP;
  const entrySet = new Set(scope.branchEntryIds);
  const rows: AdvisorRow[] = [];
  let limited = false;

  if (bytes !== undefined) {
    const tail = readTailLines(bytes, tailBytes);
    if (tail.byteTruncated) limited = true;
    for (const line of tail.lines) {
      const parsed = parseAdvisorRow(line);
      if (parsed !== null && isAdvisorRowInBranch(parsed, scope, entrySet)) rows.push(parsed);
    }
  }
  if (rows.length > maxEvents) limited = true;
  const boundedRows = rows.slice(-maxEvents);
  const newest = boundedRows.at(-1);

  if (newest === undefined) {
    const advisorCards = branchCards.filter((card) => card.kind === "advisor");
    if (advisorCards.length === 0) return { state: "none", jobId: null, consults: 0, stops: 0, lastAt: null, limited };
    return {
      state: "on",
      jobId: null,
      consults: advisorCards.length,
      stops: advisorCards.filter((c) => c.ok === false).length,
      lastAt: null,
      limited,
    };
  }

  const jobId = boundedRows.findLast((row) => row.jobId !== null)?.jobId ?? null;
  const ofJob = jobId === null ? boundedRows : boundedRows.filter((row) => row.jobId === jobId);
  return {
    state: newest.event === "disabled-by-env" ? "off" : "on",
    jobId,
    consults: ofJob.filter((row) => row.event === "consult").length,
    stops: ofJob.filter((row) => row.event === "gate_blocked").length,
    lastAt: newest.at,
    limited,
  };
}

export function projectCollabBytes(params: {
  readonly activityBytes?: Uint8Array;
  readonly advisorBytes?: Uint8Array;
  readonly scope: CollabScope;
}): CollabProjection {
  const tailBytes = params.scope.tailBytes ?? ACTIVITY_TAIL_BYTES;
  const maxEvents = params.scope.maxEvents ?? ACTIVITY_EVENT_CAP;
  let skippedMalformedLines = 0;
  let byteTruncated = false;
  const parsedEvents: ActivityEvent[] = [];

  if (params.activityBytes !== undefined) {
    const tail = readTailLines(params.activityBytes, tailBytes);
    byteTruncated = tail.byteTruncated;
    skippedMalformedLines += tail.skippedUtf8;
    for (const line of tail.lines) {
      const event = parseActivityLine(line);
      if (event === null) skippedMalformedLines += 1;
      else parsedEvents.push(event);
    }
  }

  const entrySet = new Set(params.scope.branchEntryIds);
  const attributedEvents = parsedEvents.filter((event) => {
    if (event.session !== params.scope.sessionId) return false;
    if (event.entryId !== undefined) return entrySet.has(event.entryId);
    if (event.leafId !== undefined) return event.leafId === params.scope.selectedLeafId;
    return false;
  });

  const countTruncated = attributedEvents.length > maxEvents;
  const cards = activityForLeaf(attributedEvents.slice(-maxEvents), {
    sessionId: params.scope.sessionId,
    leafId: params.scope.selectedLeafId,
    entryIds: params.scope.branchEntryIds,
  });
  const advisor = projectAdvisorFromBytes(params.advisorBytes, params.scope, cards);

  return {
    cards,
    advisor,
    limited: byteTruncated || countTruncated || advisor.limited,
    totalMatched: attributedEvents.length,
    skippedMalformedLines,
  };
}

export function readCollabProjection(params: {
  readonly registry: OmOSourceRegistry;
  readonly sourceId: string;
  readonly activityRelPath?: string | undefined;
  readonly advisorRelPath?: string | undefined;
  readonly scope: CollabScope;
}): CollabProjection {
  const readOptional = (relPath: string | undefined): Uint8Array | undefined => {
    if (relPath === undefined) return undefined;
    try {
      return params.registry.readBytes(params.sourceId, relPath);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "EACCES") throw error;
      return undefined;
    }
  };
  const activityBytes = readOptional(params.activityRelPath);
  const advisorBytes = readOptional(params.advisorRelPath);
  return projectCollabBytes({
    ...(activityBytes === undefined ? {} : { activityBytes }),
    ...(advisorBytes === undefined ? {} : { advisorBytes }),
    scope: params.scope,
  });
}
