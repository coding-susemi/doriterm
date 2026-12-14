import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { branchedSessionFixture } from "../testing/omo-fixtures.ts";
import { discoverBinding, produceOptInBinding } from "./binding.ts";
import { DashboardSourceError, OmOSourceRegistry } from "./sources.ts";

const cleanDirs: string[] = [];
const tempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (cleanDirs.length > 0) {
    const dir = cleanDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe("opt-in dashboard binding producer & discovery", () => {
  test("refuses when opt-in is disabled or HC_TERMINAL_ID is missing", () => {
    const omoRoot = tempDir("omo-bind-");
    mkdirSync(omoRoot, { recursive: true });
    const fixture = branchedSessionFixture("sess-opt");
    writeFileSync(join(omoRoot, "sess.jsonl"), fixture.jsonl, "utf8");

    const registry = new OmOSourceRegistry();
    registry.register({ id: "src-1", rootDir: omoRoot });

    expect(
      produceOptInBinding(registry, {
        optIn: false,
        sourceId: "src-1",
        sessionRelPath: "sess.jsonl",
        selectedLeafId: fixture.leafA,
        coreId: "core-1",
        env: { HC_TERMINAL_ID: "t1" },
      }),
    ).toMatchObject({ ok: false, refused: true, code: "OPT_IN_DISABLED" });

    expect(
      produceOptInBinding(registry, {
        optIn: true,
        sourceId: "src-1",
        sessionRelPath: "sess.jsonl",
        selectedLeafId: fixture.leafA,
        coreId: "core-1",
        env: {},
      }),
    ).toMatchObject({ ok: false, refused: true, code: "MISSING_TERMINAL_ID" });
  });

  test("resolves distinct selectedLeafId for branched session A vs B matching $HC_TERMINAL_ID with zero source writes", () => {
    const omoRoot = tempDir("omo-branch-");
    const hostStateDir = tempDir("host-bind-");
    mkdirSync(join(omoRoot, "sessions"), { recursive: true });
    const fixture = branchedSessionFixture("sess-branch-ab");
    writeFileSync(join(omoRoot, "sessions", "ab.jsonl"), fixture.jsonl, "utf8");
    const beforeFiles = readdirSync(omoRoot, { recursive: true });

    const registry = new OmOSourceRegistry({ stateDir: hostStateDir });
    const source = registry.register({ id: "src-ab", rootDir: omoRoot });
    const now = Date.UTC(2026, 11, 14, 0, 0, 0);

    const producedA = produceOptInBinding(registry, {
      optIn: true,
      sourceId: "src-ab",
      sessionRelPath: "sessions/ab.jsonl",
      selectedLeafId: fixture.leafA,
      coreId: "core-local",
      env: { HC_TERMINAL_ID: "t11" },
      hostStateDir,
      producerEpoch: 3,
      now,
    });
    const producedB = produceOptInBinding(registry, {
      optIn: true,
      sourceId: "src-ab",
      sessionRelPath: "sessions/ab.jsonl",
      selectedLeafId: fixture.leafB,
      coreId: "core-local",
      env: { HC_TERMINAL_ID: "t12" },
      hostStateDir,
      producerEpoch: 3,
      now,
    });

    expect(producedA.ok).toBe(true);
    expect(producedB.ok).toBe(true);
    if (!producedA.ok || !producedB.ok) return;
    expect(producedA.selectedLeafId).toBe(fixture.leafA);
    expect(producedB.selectedLeafId).toBe(fixture.leafB);
    expect(producedA.selectedLeafId).not.toBe(producedB.selectedLeafId);
    expect(readdirSync(omoRoot, { recursive: true })).toEqual(beforeFiles);

    const foundA = discoverBinding(registry, {
      sourceId: "src-ab",
      sessionRelPath: "sessions/ab.jsonl",
      hostStateDir,
      selectedLeafId: fixture.leafA,
      env: { HC_TERMINAL_ID: "t11" },
      now: now + 1_000,
    });
    const foundB = discoverBinding(registry, {
      sourceId: "src-ab",
      sessionRelPath: "sessions/ab.jsonl",
      hostStateDir,
      selectedLeafId: fixture.leafB,
      env: { HC_TERMINAL_ID: "t12" },
      now: now + 1_000,
    });
    expect(foundA).toMatchObject({
      ok: true,
      sessionId: "sess-branch-ab",
      selectedLeafId: fixture.leafA,
      terminalId: "t11",
      canonicalSessionPath: join(source.canonicalRoot, "sessions", "ab.jsonl"),
    });
    expect(foundB).toMatchObject({
      ok: true,
      sessionId: "sess-branch-ab",
      selectedLeafId: fixture.leafB,
      terminalId: "t12",
    });

    expect(
      discoverBinding(registry, {
        sourceId: "src-ab",
        sessionRelPath: "sessions/ab.jsonl",
        hostStateDir,
        selectedLeafId: fixture.leafA,
        env: { HC_TERMINAL_ID: "t12" },
        now: now + 1_000,
      }),
    ).toMatchObject({ ok: false, refused: true, code: "TERMINAL_MISMATCH" });

    expect(
      discoverBinding(registry, {
        sourceId: "src-ab",
        sessionRelPath: "sessions/ab.jsonl",
        hostStateDir,
        selectedLeafId: fixture.leafA,
        env: { HC_TERMINAL_ID: "t11" },
        now: now + 10 * 60_000,
      }),
    ).toMatchObject({ ok: false, refused: true, code: "EXPIRED" });
  });

  test("rejects writing sidecars inside a registered OmO source root and blocks junction escape on discovery", () => {
    const parent = tempDir("omo-escape-bind-");
    const omoRoot = join(parent, "omo");
    const outside = join(parent, "outside");
    mkdirSync(omoRoot, { recursive: true });
    mkdirSync(outside, { recursive: true });
    const fixture = branchedSessionFixture("sess-esc");
    writeFileSync(join(omoRoot, "sess.jsonl"), fixture.jsonl, "utf8");
    writeFileSync(join(outside, "evil.jsonl"), fixture.jsonl, "utf8");
    symlinkSync(outside, join(omoRoot, "bad-link"), process.platform === "win32" ? "junction" : "dir");

    const registry = new OmOSourceRegistry();
    registry.register({ id: "src-esc", rootDir: omoRoot });

    expect(() =>
      produceOptInBinding(registry, {
        optIn: true,
        sourceId: "src-esc",
        sessionRelPath: "sess.jsonl",
        selectedLeafId: fixture.leafA,
        coreId: "c1",
        terminalId: "t1",
        hostStateDir: omoRoot,
      }),
    ).toThrow(DashboardSourceError);

    expect(() =>
      discoverBinding(registry, {
        sourceId: "src-esc",
        sessionRelPath: "bad-link/evil.jsonl",
      }),
    ).toThrow(DashboardSourceError);
  });
});
