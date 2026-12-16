import { isRecord } from "../state/files.ts";
import type { SessionEntry } from "../testing/omo-fixtures.ts";

export interface SessionBranchRead {
  readonly ok: boolean;
  readonly sessionId: string | null;
  readonly branch: readonly SessionEntry[];
  readonly branchEntryIds: readonly string[];
  readonly skippedMalformedLines: number;
  readonly error?: string;
}

export const LATEST_LEAF_ID = "latest";
const MAX_BRANCH_STEPS = 50_000;

export function parseJsonlSessionEntries(bytes: Uint8Array): {
  readonly entries: readonly SessionEntry[];
  readonly skippedMalformedLines: number;
} {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const entries: SessionEntry[] = [];
  let skippedMalformedLines = 0;
  let start = 0;
  for (let index = 0; index < bytes.length; index += 1) {
    if (bytes[index] !== 0x0a) continue;
    const slice = bytes.subarray(start, index);
    start = index + 1;
    try {
      const lineText = decoder.decode(slice).replace(/\r$/u, "").trim();
      if (lineText === "") continue;
      const parsed: unknown = JSON.parse(lineText);
      if (
        !isRecord(parsed) ||
        typeof parsed["type"] !== "string" ||
        typeof parsed["id"] !== "string" ||
        parsed["id"] === ""
      ) {
        skippedMalformedLines += 1;
      } else {
        entries.push(parsed as unknown as SessionEntry);
      }
    } catch (error) {
      if (!(error instanceof TypeError) && !(error instanceof SyntaxError)) throw error;
      skippedMalformedLines += 1;
    }
  }
  return { entries, skippedMalformedLines };
}

export function readSessionBranch(bytes: Uint8Array, selectedLeafId: string): SessionBranchRead {
  return selectBranch(parseJsonlSessionEntries(bytes), selectedLeafId);
}

export function selectBranch(
  { entries, skippedMalformedLines }: ReturnType<typeof parseJsonlSessionEntries>,
  selectedLeafId: string,
): SessionBranchRead {
  const header = entries[0];
  if (header === undefined || header.type !== "session") {
    return {
      ok: false,
      sessionId: null,
      branch: [],
      branchEntryIds: [],
      skippedMalformedLines,
      error: "missing session header",
    };
  }
  const byId = new Map<string, SessionEntry>();
  for (const entry of entries) byId.set(entry.id, entry);

  const chain: SessionEntry[] = [];
  const seen = new Set<string>();
  let current = selectedLeafId === LATEST_LEAF_ID ? entries.at(-1) : byId.get(selectedLeafId);
  if (current === undefined) {
    return {
      ok: false,
      sessionId: header.id,
      branch: [],
      branchEntryIds: [],
      skippedMalformedLines,
      error: `selectedLeafId ${selectedLeafId} not found`,
    };
  }
  while (chain.length < MAX_BRANCH_STEPS) {
    if (seen.has(current.id)) {
      return {
        ok: false,
        sessionId: header.id,
        branch: [],
        branchEntryIds: [],
        skippedMalformedLines,
        error: `entry ancestry cycles at ${current.id}`,
      };
    }
    seen.add(current.id);
    chain.push(current);
    if (current.type === "session" || current.parentId === undefined || current.parentId === null) break;
    const parent = byId.get(current.parentId);
    if (parent === undefined) {
      return {
        ok: false,
        sessionId: header.id,
        branch: [],
        branchEntryIds: [],
        skippedMalformedLines,
        error: `entry ${current.id} names missing parent ${current.parentId}`,
      };
    }
    current = parent;
  }
  const branch = chain.toReversed();
  return {
    ok: true,
    sessionId: header.id,
    branch,
    branchEntryIds: branch.map((item) => item.id),
    skippedMalformedLines,
  };
}
