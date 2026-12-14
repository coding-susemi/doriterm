import { isRecord } from "../state/files.ts";
import type { DashboardSnapshot } from "./projection.ts";

export const MAX_DASHBOARD_CLIENT_LINE = 16 * 1024;
export const MAX_DASHBOARD_QUEUE = 4;

export interface DashboardLink {
  send(bytes: Uint8Array): unknown;
  onData(handler: (bytes: Uint8Array) => unknown): unknown;
  onClose(handler: () => void): unknown;
  close(code?: number, reason?: string): void;
  availableWindow?(): number | undefined;
}

export interface DashboardSubscribeLine {
  readonly t: "subscribe";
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

export type DashboardClientLine =
  | DashboardSubscribeLine
  | { readonly t: "unsubscribe" }
  | { readonly t: "ping"; readonly id?: string | number | undefined }
  | { readonly t: "unknown" };

export type DashboardHostLine =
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

const optStr = (obj: Readonly<Record<string, unknown>>, key: string): string | undefined =>
  typeof obj[key] === "string" && obj[key] !== "" ? obj[key] : undefined;

const optStrArr = (obj: Readonly<Record<string, unknown>>, key: string): readonly string[] | undefined => {
  const val = obj[key];
  if (!Array.isArray(val)) return undefined;
  return val.every((item) => typeof item === "string") ? val : undefined;
};

export function parseDashboardClientLine(text: string): DashboardClientLine {
  const raw: unknown = JSON.parse(text);
  if (!isRecord(raw) || typeof raw["t"] !== "string") throw new Error("expected object with string t");
  switch (raw["t"]) {
    case "subscribe": {
      const sourceId = optStr(raw, "sourceId");
      const sessionId = optStr(raw, "sessionId");
      const sessionRelPath = optStr(raw, "sessionRelPath");
      const selectedLeafId = optStr(raw, "selectedLeafId");
      if (sourceId === undefined || (sessionRelPath === undefined && sessionId === undefined)) {
        throw new Error("subscribe requires sourceId and sessionRelPath or sessionId");
      }
      return {
        t: "subscribe",
        sourceId,
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(sessionRelPath === undefined ? {} : { sessionRelPath }),
        ...(selectedLeafId === undefined ? {} : { selectedLeafId }),
        dagRelPaths: optStrArr(raw, "dagRelPaths"),
        dagDirRelPath: optStr(raw, "dagDirRelPath"),
        workerRelPaths: optStrArr(raw, "workerRelPaths"),
        workersDirRelPath: optStr(raw, "workersDirRelPath"),
        collabRelPath: optStr(raw, "collabRelPath"),
        advisorRelPath: optStr(raw, "advisorRelPath"),
      };
    }
    case "unsubscribe":
      return { t: "unsubscribe" };
    case "ping": {
      const id = raw["id"];
      return typeof id === "string" || typeof id === "number" ? { t: "ping", id } : { t: "ping" };
    }
    default:
      return { t: "unknown" };
  }
}

export function parseDashboardHostLine(text: string): DashboardHostLine {
  const raw: unknown = JSON.parse(text);
  if (!isRecord(raw) || typeof raw["t"] !== "string") throw new Error("expected host frame with string t");
  return raw as unknown as DashboardHostLine;
}

export const encodeDashboardLine = (line: DashboardHostLine | DashboardClientLine): string =>
  `${JSON.stringify(line)}\n`;
