import { expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDashboardProjectionWatcher } from "./projection.ts";
import { OmOSourceRegistry } from "./sources.ts";

const header = (id: string) => JSON.stringify({ type: "session", id }) + "\n";

test("dashboard keeps partial UTF-8 across appends and resets on truncation, regrowth and rotation", () => {
  const rootDir = mkdtempSync(join(tmpdir(), "session-cursor-"));
  const registry = new OmOSourceRegistry();
  registry.register({ id: "local", rootDir });
  const file = join(rootDir, "session.jsonl");
  const entry = Buffer.from('{"type":"message","parentId":"first","id":"끝"}\n');
  writeFileSync(file, header("first"));
  appendFileSync(file, entry.subarray(0, -4));
  const watcher = createDashboardProjectionWatcher({
    target: { registry, sourceId: "local", sessionRelPath: "session.jsonl", selectedLeafId: "latest" },
    watchDir: () => ({ close() {} }),
  });
  try {
    expect(watcher.start().branchEntryIds).toEqual(["first"]);
    appendFileSync(file, entry.subarray(-4));
    expect(watcher.refresh().branchEntryIds).toEqual(["first", "끝"]);
    writeFileSync(file, header("x"));
    expect(watcher.refresh().branchEntryIds).toEqual(["x"]);
    writeFileSync(file, header("regrown"));
    expect(watcher.refresh().branchEntryIds).toEqual(["regrown"]);
    renameSync(file, `${file}.1`);
    writeFileSync(file, header("rotated"));
    expect(watcher.refresh().branchEntryIds).toEqual(["rotated"]);
  } finally {
    watcher.stop();
    rmSync(rootDir, { recursive: true, force: true });
  }
});
