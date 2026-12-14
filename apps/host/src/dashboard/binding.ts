import { existsSync, mkdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { isRecord, readJson, writePrivateJson } from "../state/files.ts";
import {
  ancestryOf,
  classifyBinding,
  readSessionJsonl,
  type BindingContext,
  type BindingExpectation,
  type ParsedSession,
  type SessionBinding,
} from "../testing/omo-fixtures.ts";
import { DashboardSourceError, type OmOSourceRegistry } from "./sources.ts";

export const BINDINGS_SUBDIR = "dashboard-bindings";
const DEFAULT_TTL_MS = 5 * 60_000;

export interface ProduceBindingInput {
  readonly optIn: boolean;
  readonly sourceId: string;
  readonly sessionRelPath: string;
  readonly selectedLeafId: string;
  readonly coreId: string;
  readonly terminalId?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly hostStateDir?: string;
  readonly producerEpoch?: number;
  readonly title?: string;
  readonly now?: number;
  readonly ttlMs?: number;
}

export interface DiscoverBindingQuery {
  readonly sourceId: string;
  readonly sessionRelPath: string;
  readonly bindingRelPath?: string;
  readonly hostStateDir?: string;
  readonly selectedLeafId?: string;
  readonly terminalId?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly producerEpoch?: number;
  readonly now?: number;
}

export type BindingResult =
  | {
      readonly ok: true;
      readonly binding: SessionBinding;
      readonly expectation: BindingExpectation;
      readonly sessionId: string;
      readonly selectedLeafId: string;
      readonly branchEntryIds: readonly string[];
      readonly terminalId: string;
      readonly canonicalSessionPath: string;
      readonly canonicalBindingPath?: string;
    }
  | { readonly ok: false; readonly refused: true; readonly reason: string; readonly code: string };

const safeSegment = (value: string): string => value.replace(/[^A-Za-z0-9._-]/gu, "_");

export function bindingSidecarPath(hostStateDir: string, sourceId: string, sessionId: string, leafId: string): string {
  return join(
    hostStateDir,
    BINDINGS_SUBDIR,
    `${safeSegment(sourceId)}--${safeSegment(sessionId)}--${safeSegment(leafId)}.json`,
  );
}

const isNonEmptyString = (value: unknown): value is string => typeof value === "string" && value !== "";

function parseSessionBinding(raw: unknown): SessionBinding | null {
  if (!isRecord(raw) || raw["v"] !== 1) return null;
  const {
    sessionId,
    selectedLeafId,
    branchEntryIds,
    producerEpoch,
    coreId,
    hcTerminalAddress: addr,
    title,
    observedAt,
    expiresAt,
  } = raw;
  if (
    !isNonEmptyString(sessionId) ||
    !isNonEmptyString(selectedLeafId) ||
    !Array.isArray(branchEntryIds) ||
    !branchEntryIds.every(isNonEmptyString) ||
    typeof producerEpoch !== "number" ||
    !isNonEmptyString(coreId) ||
    !isRecord(addr) ||
    !isNonEmptyString(addr["coreId"]) ||
    !isNonEmptyString(addr["address"]) ||
    typeof title !== "string" ||
    typeof observedAt !== "string" ||
    typeof expiresAt !== "string"
  ) {
    return null;
  }
  return {
    v: 1,
    sessionId,
    selectedLeafId,
    branchEntryIds,
    producerEpoch,
    coreId,
    hcTerminalAddress: { coreId: addr["coreId"], address: addr["address"] },
    title,
    observedAt,
    expiresAt,
  };
}

function readParsedSession(
  registry: OmOSourceRegistry,
  sourceId: string,
  sessionRelPath: string,
): { readonly parsed: ParsedSession; readonly canonicalSessionPath: string } {
  const checked = registry.resolveWithin(sourceId, sessionRelPath);
  const parsed = readSessionJsonl(registry.readBytes(sourceId, sessionRelPath), checked.canonicalPath);
  return { parsed, canonicalSessionPath: checked.canonicalPath };
}

/** Opt-in `(sessionId, selectedLeafId, terminalId)` binding producer (`K-2`): writes ONLY inside `hostStateDir`. */
export function produceOptInBinding(registry: OmOSourceRegistry, input: ProduceBindingInput): BindingResult {
  if (!input.optIn) return { ok: false, refused: true, reason: "opt-in-disabled", code: "OPT_IN_DISABLED" };
  const sourceCheck = registry.get(input.sourceId);
  if (!sourceCheck.ok) return sourceCheck;
  const terminalId = input.terminalId ?? input.env?.["HC_TERMINAL_ID"] ?? "";
  if (terminalId === "")
    return { ok: false, refused: true, reason: "missing-terminal-id", code: "MISSING_TERMINAL_ID" };

  const { parsed, canonicalSessionPath } = readParsedSession(registry, input.sourceId, input.sessionRelPath);
  const branchEntryIds = ancestryOf(parsed.entries, input.selectedLeafId, canonicalSessionPath).map((e) => e.id);
  const now = input.now ?? Date.now();
  const epoch = input.producerEpoch ?? 1;
  const binding: SessionBinding = {
    v: 1,
    sessionId: parsed.sessionId,
    selectedLeafId: input.selectedLeafId,
    branchEntryIds,
    producerEpoch: epoch,
    coreId: input.coreId,
    hcTerminalAddress: { coreId: input.coreId, address: terminalId },
    title: input.title ?? basename(canonicalSessionPath),
    observedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + (input.ttlMs ?? DEFAULT_TTL_MS)).toISOString(),
  };

  let canonicalBindingPath: string | undefined;
  if (input.hostStateDir !== undefined) {
    if (registry.containsPath(input.hostStateDir)) {
      throw new DashboardSourceError(
        "EACCES",
        "refused: binding producer must never write inside a registered OmO source root",
        { sourceId: input.sourceId, path: input.hostStateDir },
      );
    }
    const outPath = resolve(
      bindingSidecarPath(input.hostStateDir, input.sourceId, parsed.sessionId, input.selectedLeafId),
    );
    mkdirSync(resolve(input.hostStateDir, BINDINGS_SUBDIR), { recursive: true, mode: 0o700 });
    writePrivateJson(outPath, binding);
    canonicalBindingPath = outPath;
  }

  const context: BindingContext = {
    now,
    sessionId: parsed.sessionId,
    selectedLeafId: input.selectedLeafId,
    branchEntryIds,
    producerEpoch: epoch,
  };
  return {
    ok: true,
    binding,
    expectation: classifyBinding(binding, context),
    sessionId: parsed.sessionId,
    selectedLeafId: input.selectedLeafId,
    branchEntryIds,
    terminalId,
    canonicalSessionPath,
    ...(canonicalBindingPath === undefined ? {} : { canonicalBindingPath }),
  };
}

/** Discovers and validates a `(sessionId, selectedLeafId, terminalId)` binding against a registered OmO root. */
export function discoverBinding(registry: OmOSourceRegistry, query: DiscoverBindingQuery): BindingResult {
  const sourceCheck = registry.get(query.sourceId);
  if (!sourceCheck.ok) return sourceCheck;
  const { parsed, canonicalSessionPath } = readParsedSession(registry, query.sourceId, query.sessionRelPath);

  let rawBinding: unknown;
  let canonicalBindingPath: string | undefined;
  if (query.bindingRelPath !== undefined) {
    canonicalBindingPath = registry.resolveWithin(query.sourceId, query.bindingRelPath).canonicalPath;
    rawBinding = JSON.parse(registry.readText(query.sourceId, query.bindingRelPath));
  } else if (query.hostStateDir !== undefined && query.selectedLeafId !== undefined) {
    const candidate = resolve(
      bindingSidecarPath(query.hostStateDir, query.sourceId, parsed.sessionId, query.selectedLeafId),
    );
    if (existsSync(candidate)) {
      rawBinding = readJson(candidate);
      canonicalBindingPath = candidate;
    }
  }

  const parsedBinding = parseSessionBinding(rawBinding);
  if (parsedBinding === null) return { ok: false, refused: true, reason: "no-binding", code: "NO_BINDING" };
  const leafId = query.selectedLeafId ?? parsedBinding.selectedLeafId;
  const branchEntryIds = ancestryOf(parsed.entries, leafId, canonicalSessionPath).map((entry) => entry.id);
  const expectation = classifyBinding(parsedBinding, {
    now: query.now ?? Date.now(),
    sessionId: parsed.sessionId,
    selectedLeafId: leafId,
    branchEntryIds,
    producerEpoch: query.producerEpoch ?? parsedBinding.producerEpoch,
  });
  if (!expectation.usable) {
    return { ok: false, refused: true, reason: expectation.reason, code: expectation.state.toUpperCase() };
  }
  const expectedTerminal = query.terminalId ?? query.env?.["HC_TERMINAL_ID"];
  if (
    expectedTerminal !== undefined &&
    expectedTerminal !== "" &&
    parsedBinding.hcTerminalAddress.address !== expectedTerminal
  ) {
    return { ok: false, refused: true, reason: "terminal-mismatch", code: "TERMINAL_MISMATCH" };
  }
  return {
    ok: true,
    binding: parsedBinding,
    expectation,
    sessionId: parsedBinding.sessionId,
    selectedLeafId: leafId,
    branchEntryIds,
    terminalId: parsedBinding.hcTerminalAddress.address,
    canonicalSessionPath,
    ...(canonicalBindingPath === undefined ? {} : { canonicalBindingPath }),
  };
}
