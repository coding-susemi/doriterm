import { stripVTControlCharacters } from "node:util";
import { isRecord } from "../state/files.ts";
import type { DagState } from "../testing/omo-fixtures.ts";
import type { OmOSourceRegistry } from "./sources.ts";

export const DAG_SCHEMA_VERSION = 1;
export const MAX_DAG_RUNS = 32;
export const MAX_DAG_NODES = 256;
export const MAX_DAG_EDGES = 1024;

export interface DagProjectedNode {
  readonly id: string;
  readonly label: string;
  readonly state: DagState;
  readonly attempt: number;
  readonly taskId?: string;
  readonly error?: string;
}

export interface DagProjectedEdge {
  readonly from: string;
  readonly to: string;
}

export interface DagRunProjection {
  readonly runId: string;
  readonly runKey: string;
  readonly name: string;
  readonly status: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly nodes: readonly DagProjectedNode[];
  readonly edges: readonly DagProjectedEdge[];
  readonly layers: readonly (readonly DagProjectedNode[])[];
  readonly cycleIsolated: boolean;
  readonly error?: string;
}

export interface DagProjection {
  readonly runs: readonly DagRunProjection[];
  readonly limited: boolean;
  readonly skippedMalformedFiles: number;
  readonly skippedForeignRuns: number;
  readonly skippedUnsupportedSchema: number;
}

const VALID_STATES = new Set<string>([
  "pending",
  "blocked",
  "scheduled",
  "running",
  "paused",
  "completed",
  "failed",
  "cancelled",
  "skipped",
]);
const cleanText = (value: unknown): string => {
  if (typeof value !== "string") return "";
  const stripped = stripVTControlCharacters(value);
  let out = "";
  for (const ch of stripped) {
    const code = ch.codePointAt(0) ?? 0;
    const isCtrl =
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069);
    out += isCtrl ? " " : ch;
  }
  return out;
};
const strField = (obj: Readonly<Record<string, unknown>>, primary: string, alt: string): string =>
  typeof obj[primary] === "string" ? obj[primary] : typeof obj[alt] === "string" ? obj[alt] : "";

function readNodeError(rawNode: Readonly<Record<string, unknown>>): string | undefined {
  const errObj = isRecord(rawNode["last_error"])
    ? rawNode["last_error"]
    : isRecord(rawNode["error"])
      ? rawNode["error"]
      : undefined;
  if (errObj === undefined || typeof errObj["message"] !== "string") return undefined;
  const cleaned = cleanText(errObj["message"]).trim();
  return cleaned === "" ? undefined : cleaned;
}

function normalizeNodes(rawNodes: readonly unknown[]) {
  const nodeIds = new Set<string>();
  const nodes: DagProjectedNode[] = [];
  let limited = false;
  for (const item of rawNodes) {
    if (nodes.length >= MAX_DAG_NODES) {
      limited = true;
      break;
    }
    if (!isRecord(item) || typeof item["id"] !== "string" || item["id"] === "" || nodeIds.has(item["id"])) return null;
    const state = item["state"];
    if (typeof state !== "string" || !VALID_STATES.has(state)) return null;
    nodeIds.add(item["id"]);
    const attempt =
      typeof item["attempt"] === "number" && Number.isSafeInteger(item["attempt"]) && item["attempt"] >= 0
        ? item["attempt"]
        : 0;
    const taskId = strField(item, "taskId", "task_id") || undefined;
    const errText = readNodeError(item);
    nodes.push({
      id: item["id"],
      label: cleanText(typeof item["label"] === "string" ? item["label"] : item["id"]),
      state: state as DagState,
      attempt,
      ...(taskId === undefined ? {} : { taskId }),
      ...(errText === undefined ? {} : { error: errText }),
    });
  }
  return { nodes, nodeIds, limited };
}

function normalizeEdges(rawEdges: readonly unknown[], nodeIds: ReadonlySet<string>, allowPartialNodes: boolean) {
  const seen = new Set<string>();
  const edges: DagProjectedEdge[] = [];
  let limited = false;
  for (const item of rawEdges) {
    if (edges.length >= MAX_DAG_EDGES) {
      limited = true;
      break;
    }
    if (!isRecord(item) || typeof item["from"] !== "string" || typeof item["to"] !== "string") return null;
    const { from, to } = item;
    if (!nodeIds.has(from) || !nodeIds.has(to)) {
      if (allowPartialNodes) continue;
      return null;
    }
    const key = JSON.stringify([from, to]);
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push({ from, to });
  }
  return { edges, limited };
}

function computeLayers(nodes: readonly DagProjectedNode[], edges: readonly DagProjectedEdge[]) {
  const remaining = new Set(nodes.map((node) => node.id));
  const done = new Set<string>();
  const layers: (readonly DagProjectedNode[])[] = [];
  while (remaining.size > 0) {
    const row = nodes.filter(
      (node) => remaining.has(node.id) && edges.every((edge) => edge.to !== node.id || done.has(edge.from)),
    );
    if (row.length === 0) return { ok: false as const, cycleNodeIds: [...remaining] };
    layers.push(row);
    for (const node of row) {
      remaining.delete(node.id);
      done.add(node.id);
    }
  }
  return { ok: true as const, layers };
}

function projectSingleRun(
  raw: Readonly<Record<string, unknown>>,
): { readonly run: DagRunProjection; readonly limited: boolean } | null {
  const runId = strField(raw, "runId", "run_id");
  const status = raw["status"];
  if (runId === "" || typeof status !== "string" || !Array.isArray(raw["nodes"]) || !Array.isArray(raw["edges"]))
    return null;
  const nodesRes = normalizeNodes(raw["nodes"]);
  if (nodesRes === null) return null;
  const edgesRes = normalizeEdges(raw["edges"], nodesRes.nodeIds, nodesRes.limited);
  if (edgesRes === null) return null;
  const layered = computeLayers(nodesRes.nodes, edgesRes.edges);
  const runKey = strField(raw, "runKey", "run_key") || runId;
  const name = cleanText(typeof raw["name"] === "string" ? raw["name"] : runKey);
  const createdAt = strField(raw, "createdAt", "created_at");
  const updatedAt = strField(raw, "updatedAt", "updated_at");
  return {
    limited: nodesRes.limited || edgesRes.limited,
    run: layered.ok
      ? {
          runId,
          runKey,
          name,
          status,
          createdAt,
          updatedAt,
          nodes: nodesRes.nodes,
          edges: edgesRes.edges,
          layers: layered.layers,
          cycleIsolated: false,
        }
      : {
          runId,
          runKey,
          name,
          status: "error",
          createdAt,
          updatedAt,
          nodes: nodesRes.nodes,
          edges: edgesRes.edges,
          layers: [],
          cycleIsolated: true,
          error: `cycle isolated in DAG run ${runId} (${layered.cycleNodeIds.join(", ")})`,
        },
  };
}

export function projectDagCheckpoints(rawCheckpoints: readonly unknown[], sessionId: string): DagProjection {
  const runs: DagRunProjection[] = [];
  let limited = false;
  let skippedForeignRuns = 0;
  let skippedUnsupportedSchema = 0;
  let skippedMalformed = 0;
  for (const raw of rawCheckpoints) {
    if (!isRecord(raw)) {
      skippedMalformed += 1;
      continue;
    }
    if (raw["schemaVersion"] !== DAG_SCHEMA_VERSION) {
      skippedUnsupportedSchema += 1;
      continue;
    }
    if ((raw["parentSessionId"] ?? raw["parent_session_id"]) !== sessionId) {
      skippedForeignRuns += 1;
      continue;
    }
    const projected = projectSingleRun(raw);
    if (projected === null) skippedMalformed += 1;
    else {
      if (projected.limited) limited = true;
      runs.push(projected.run);
    }
  }
  const sorted = runs.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt) || a.runId.localeCompare(b.runId));
  if (sorted.length > MAX_DAG_RUNS) limited = true;
  return {
    runs: sorted.slice(0, MAX_DAG_RUNS),
    limited,
    skippedMalformedFiles: skippedMalformed,
    skippedForeignRuns,
    skippedUnsupportedSchema,
  };
}

export function readDagProjection(params: {
  readonly registry: OmOSourceRegistry;
  readonly sourceId: string;
  readonly relPaths: readonly string[];
  readonly sessionId: string;
  readonly maxBytesPerFile?: number;
}): DagProjection {
  const checkpoints: unknown[] = [];
  let unreadableOrBadJson = 0;
  for (const relPath of params.relPaths) {
    try {
      checkpoints.push(JSON.parse(params.registry.readText(params.sourceId, relPath, params.maxBytesPerFile)));
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "EACCES") throw error;
      if (!(error instanceof SyntaxError) && !(error instanceof Error)) throw error;
      unreadableOrBadJson += 1;
    }
  }
  const projected = projectDagCheckpoints(checkpoints, params.sessionId);
  return { ...projected, skippedMalformedFiles: projected.skippedMalformedFiles + unreadableOrBadJson };
}
