import type { DashboardSnapshot, DashboardSubscribeTarget } from "./dashboard-types.ts";

export * from "./dashboard-types.ts";

export type DashboardHostFrame =
  | { readonly t: "snapshot"; readonly epoch: number; readonly seq: number; readonly snapshot: DashboardSnapshot }
  | {
      readonly t: "update";
      readonly epoch: number;
      readonly baseSeq: number;
      readonly seq: number;
      readonly snapshot: DashboardSnapshot;
    }
  | { readonly t: "pong"; readonly id?: string | number | undefined }
  | { readonly t: "error"; readonly code: string; readonly message: string };

export class DashboardProtocolError extends Error {
  override readonly name = "DashboardProtocolError";
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requirePositiveInt(obj: Readonly<Record<string, unknown>>, key: string): number {
  const val = obj[key];
  if (typeof val !== "number" || !Number.isSafeInteger(val) || val < 1) {
    throw new DashboardProtocolError(`dashboard frame ${key} must be a positive integer`);
  }
  return val;
}

function isDashboardSnapshot(value: unknown): value is DashboardSnapshot {
  if (!isRecord(value) || value["v"] !== 1 || typeof value["sourceId"] !== "string") return false;
  if (value["sessionId"] !== null && typeof value["sessionId"] !== "string") return false;
  if (typeof value["selectedLeafId"] !== "string" || !Array.isArray(value["branchEntryIds"])) return false;
  if (typeof value["revision"] !== "number" || typeof value["capturedAt"] !== "number") return false;
  return isRecord(value["todo"]) && isRecord(value["dag"]) && isRecord(value["workers"]) && isRecord(value["collab"]);
}

function requireSnapshot(value: unknown): DashboardSnapshot {
  if (!isDashboardSnapshot(value)) {
    throw new DashboardProtocolError("dashboard frame snapshot is invalid");
  }
  return value;
}

export function parseDashboardHostFrame(line: string): DashboardHostFrame {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch (error) {
    throw new DashboardProtocolError("dashboard frame is not valid JSON", { cause: error });
  }
  if (!isRecord(raw) || typeof raw["t"] !== "string") {
    throw new DashboardProtocolError("dashboard frame requires string t");
  }
  switch (raw["t"]) {
    case "snapshot":
      return {
        t: "snapshot",
        epoch: requirePositiveInt(raw, "epoch"),
        seq: requirePositiveInt(raw, "seq"),
        snapshot: requireSnapshot(raw["snapshot"]),
      };
    case "update": {
      const epoch = requirePositiveInt(raw, "epoch");
      const baseSeq = requirePositiveInt(raw, "baseSeq");
      const seq = requirePositiveInt(raw, "seq");
      if (seq <= baseSeq) {
        throw new DashboardProtocolError("dashboard update frame seq must exceed baseSeq");
      }
      return {
        t: "update",
        epoch,
        baseSeq,
        seq,
        snapshot: requireSnapshot(raw["snapshot"]),
      };
    }
    case "pong": {
      const id = raw["id"];
      return typeof id === "string" || typeof id === "number" ? { t: "pong", id } : { t: "pong" };
    }
    case "error": {
      const code = typeof raw["code"] === "string" ? raw["code"] : "UNKNOWN_ERROR";
      const message = typeof raw["message"] === "string" ? raw["message"] : "dashboard stream error";
      return { t: "error", code, message };
    }
    default:
      throw new DashboardProtocolError(`unknown dashboard host frame type: ${raw["t"]}`);
  }
}

export const encodeSubscribeRequest = (target: DashboardSubscribeTarget): string =>
  `${JSON.stringify({ t: "subscribe", ...target })}\n`;

export const encodeUnsubscribeRequest = (): string => `${JSON.stringify({ t: "unsubscribe" })}\n`;

export const encodePingRequest = (id?: string | number): string =>
  `${JSON.stringify(id === undefined ? { t: "ping" } : { t: "ping", id })}\n`;
