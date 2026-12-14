import { stripVTControlCharacters } from "node:util";
import { isRecord } from "../state/files.ts";
import type { OmOSourceRegistry } from "./sources.ts";

export const MAX_WORKERS = 100;

const TASK_ID_PATTERN = /^st_[A-Za-z0-9_-]{1,253}$/u;
const TERMINAL_STATUSES = new Set<string>(["completed", "error", "failed", "cancelled", "interrupted", "lost"]);

export interface WorkerDto {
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

export interface WorkersProjection {
  readonly workers: readonly WorkerDto[];
  readonly limited: boolean;
  readonly skippedMalformedFiles: number;
}

interface ParsedWorkerRecord {
  readonly dto: WorkerDto;
}

function cleanLimitedText(value: unknown, limit: number): string | undefined {
  if (typeof value !== "string") return undefined;
  let out = "";
  for (const ch of stripVTControlCharacters(value)) {
    const code = ch.codePointAt(0) ?? 0;
    const isCtrl =
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069);
    out += isCtrl ? " " : ch;
  }
  const cleaned = out.trim();
  return cleaned === "" ? undefined : cleaned.slice(0, limit);
}

function nonNegativeInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function isoString(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function readProgress(raw: Readonly<Record<string, unknown>>, terminal: boolean): string | undefined {
  if (terminal) return undefined;
  const live = isRecord(raw["live_progress"]) ? raw["live_progress"] : undefined;
  if (live === undefined) return undefined;
  const tool = cleanLimitedText(live["current_tool"], 128);
  const line = cleanLimitedText(live["last_assistant_line"], 512);
  const combined = [tool === undefined ? undefined : `[${tool}]`, line]
    .filter((part): part is string => part !== undefined)
    .join(" ");
  if (combined !== "") return combined.slice(0, 512);
  return cleanLimitedText(live["activity"], 512);
}

function resolveModel(raw: Readonly<Record<string, unknown>>): {
  readonly model?: string;
  readonly reasoningEffort?: string;
} {
  const resolved = isRecord(raw["resolved_model"]) ? raw["resolved_model"] : undefined;
  const requested = isRecord(raw["requested_model"]) ? raw["requested_model"] : undefined;
  const effective = isRecord(raw["effective_model"]) ? raw["effective_model"] : undefined;
  const model =
    cleanLimitedText(resolved?.["model_id"], 256)?.toLowerCase() ??
    cleanLimitedText(resolved?.["display"], 256) ??
    cleanLimitedText(raw["model"], 256);
  const effort =
    cleanLimitedText(resolved?.["reasoning_effort"], 64) ??
    cleanLimitedText(requested?.["reasoning_effort"], 64) ??
    cleanLimitedText(effective?.["reasoning_effort"], 64);
  return {
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { reasoningEffort: effort }),
  };
}

function normalizeWorkerRecord(raw: unknown): ParsedWorkerRecord | null {
  if (!isRecord(raw)) return null;
  const id = raw["task_id"];
  const parentSessionId = raw["parent_session_id"];
  const status = cleanLimitedText(raw["status"], 64);
  if (
    typeof id !== "string" ||
    !TASK_ID_PATTERN.test(id) ||
    typeof parentSessionId !== "string" ||
    parentSessionId === "" ||
    status === undefined
  ) {
    return null;
  }

  const terminal = TERMINAL_STATUSES.has(status);
  const live = isRecord(raw["live_progress"]) ? raw["live_progress"] : undefined;
  const stats = isRecord(raw["run_stats"]) ? raw["run_stats"] : undefined;
  const parentTaskId =
    typeof raw["parent_task_id"] === "string" && TASK_ID_PATTERN.test(raw["parent_task_id"])
      ? raw["parent_task_id"]
      : undefined;
  const childSessionId =
    typeof raw["child_session_id"] === "string" && raw["child_session_id"] !== "" ? raw["child_session_id"] : undefined;
  const description =
    cleanLimitedText(raw["description"], 2000) ??
    cleanLimitedText(raw["task_summary"], 2000) ??
    cleanLimitedText(raw["name"], 2000);
  const agent = cleanLimitedText(raw["agent_type"], 128) ?? cleanLimitedText(raw["category"], 128);
  const { model, reasoningEffort } = resolveModel(raw);
  const createdAt = isoString(raw["created_at"]);
  const startedAt = isoString(live?.["started_at"]) ?? createdAt;
  const updatedAt = isoString(raw["updated_at"]);
  const completedAt = isoString(raw["terminal_at"]) ?? (terminal ? updatedAt : undefined);
  const progress = readProgress(raw, terminal);
  const turns = nonNegativeInt(live?.["turns"]) ?? nonNegativeInt(stats?.["turns"]);
  const toolCalls = nonNegativeInt(live?.["tool_calls"]) ?? nonNegativeInt(stats?.["tool_calls"]);

  const dto: WorkerDto = {
    id,
    parentSessionId,
    status,
    ...(parentTaskId === undefined ? {} : { parentTaskId }),
    ...(childSessionId === undefined ? {} : { childSessionId }),
    ...(description === undefined ? {} : { description }),
    ...(agent === undefined ? {} : { agent }),
    ...(model === undefined ? {} : { model }),
    ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
    ...(createdAt === undefined ? {} : { createdAt }),
    ...(startedAt === undefined ? {} : { startedAt }),
    ...(completedAt === undefined ? {} : { completedAt }),
    ...(updatedAt === undefined ? {} : { updatedAt }),
    ...(progress === undefined ? {} : { progress }),
    ...(turns === undefined ? {} : { turns }),
    ...(toolCalls === undefined ? {} : { toolCalls }),
  };
  return { dto };
}

export function projectWorkers(
  rawRecords: readonly unknown[],
  sessionId: string,
  maxWorkers = MAX_WORKERS,
): WorkersProjection {
  const byId = new Map<string, WorkerDto>();
  let skippedMalformedFiles = 0;

  for (const raw of rawRecords) {
    const parsed = normalizeWorkerRecord(raw);
    if (parsed === null) {
      skippedMalformedFiles += 1;
      continue;
    }
    const existing = byId.get(parsed.dto.id);
    if (existing !== undefined && existing.updatedAt !== undefined && parsed.dto.updatedAt !== undefined) {
      if (parsed.dto.updatedAt < existing.updatedAt) continue;
    }
    byId.set(parsed.dto.id, parsed.dto);
  }

  const selected = new Map<string, WorkerDto>();
  const activeSessions = new Set<string>([sessionId]);
  let expanded = true;

  while (expanded) {
    expanded = false;
    for (const dto of byId.values()) {
      if (selected.has(dto.id)) continue;
      const ownedBySession = activeSessions.has(dto.parentSessionId);
      const ownedByParentTask = dto.parentTaskId !== undefined && selected.has(dto.parentTaskId);
      if (!ownedBySession && !ownedByParentTask) continue;
      selected.set(dto.id, dto);
      if (dto.childSessionId !== undefined && !activeSessions.has(dto.childSessionId)) {
        activeSessions.add(dto.childSessionId);
      }
      expanded = true;
    }
  }

  const allWorkers = [...selected.values()].toSorted((a, b) => a.id.localeCompare(b.id));
  const limited = allWorkers.length > maxWorkers;
  return {
    workers: limited ? allWorkers.slice(0, maxWorkers) : allWorkers,
    limited,
    skippedMalformedFiles,
  };
}

export function readWorkersProjection(params: {
  readonly registry: OmOSourceRegistry;
  readonly sourceId: string;
  readonly relPaths: readonly string[];
  readonly sessionId: string;
  readonly maxBytesPerFile?: number;
  readonly maxWorkers?: number;
}): WorkersProjection {
  const rawRecords: unknown[] = [];
  let unreadableOrBadJson = 0;

  for (const relPath of params.relPaths) {
    let text: string;
    try {
      text = params.registry.readText(params.sourceId, relPath, params.maxBytesPerFile);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "EACCES") throw error;
      unreadableOrBadJson += 1;
      continue;
    }
    try {
      rawRecords.push(JSON.parse(text));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      unreadableOrBadJson += 1;
    }
  }

  const projected = projectWorkers(rawRecords, params.sessionId, params.maxWorkers);
  return {
    ...projected,
    skippedMalformedFiles: projected.skippedMalformedFiles + unreadableOrBadJson,
  };
}
