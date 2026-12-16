import { statSync } from "node:fs";
import type { DashboardProjectionTarget } from "./projection.ts";
import { parseJsonlSessionEntries, selectBranch } from "./session-branch.ts";

/** One bounded session per watcher. Revalidate containment even on a hit. Never retain a file descriptor. */
export function sessionCursor() {
  let identity = "";
  let version = "";
  let prefix = Buffer.alloc(0);
  let parsed: ReturnType<typeof parseJsonlSessionEntries> = { entries: [], skippedMalformedLines: 0 };
  return ({ registry, sourceId, sessionRelPath, selectedLeafId }: DashboardProjectionTarget) => {
    const { canonicalPath } = registry.resolveWithin(sourceId, sessionRelPath);
    const stat = statSync(canonicalPath, { bigint: true });
    const key = JSON.stringify([canonicalPath, String(stat.dev), String(stat.ino), String(stat.birthtimeNs)]);
    const next = `${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
    if (identity !== key || version !== next) {
      // A larger file can still be a truncated-and-regrown transcript. Check the complete prefix before
      // reusing decoded entries. The registry's normal read limit applies; only complete lines advance.
      const bytes = registry.readBytes(sourceId, sessionRelPath);
      const offset =
        identity === key && bytes.length >= prefix.length && prefix.equals(bytes.subarray(0, prefix.length))
          ? prefix.length
          : 0;
      const delta = parseJsonlSessionEntries(bytes.subarray(offset));
      parsed = offset
        ? {
            entries: [...parsed.entries, ...delta.entries],
            skippedMalformedLines: parsed.skippedMalformedLines + delta.skippedMalformedLines,
          }
        : delta;
      prefix = Buffer.from(bytes.subarray(0, bytes.lastIndexOf(10) + 1));
      identity = key;
      version = next;
    }
    return selectBranch(parsed, selectedLeafId);
  };
}
