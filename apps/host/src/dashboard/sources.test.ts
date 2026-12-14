import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DashboardSourceError, OmOSourceRegistry, isContainedPath } from "./sources.ts";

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

describe("OmOSourceRegistry", () => {
  test("starts empty without auto-reading ~/.omo and refuses unregistered sources", () => {
    const registry = new OmOSourceRegistry();
    expect(registry.list()).toEqual([]);
    expect(registry.get("live-omo")).toEqual({
      ok: false,
      refused: true,
      reason: "unregistered",
      code: "UNREGISTERED",
    });
    expect(() => registry.readText("live-omo", "sessions/a.jsonl")).toThrow(DashboardSourceError);
    try {
      registry.readText("live-omo", "sessions/a.jsonl");
    } catch (error) {
      expect(error).toBeInstanceOf(DashboardSourceError);
      expect((error as DashboardSourceError).code).toBe("UNREGISTERED");
    }
  });

  test("reads registered files read-only and persists registry state only inside host stateDir", () => {
    const omoRoot = tempDir("omo-root-");
    const hostStateDir = tempDir("host-state-");
    mkdirSync(join(omoRoot, "sessions"), { recursive: true });
    writeFileSync(join(omoRoot, "sessions", "s1.jsonl"), '{"type":"session","id":"s1"}\n', "utf8");
    const beforeSourceFiles = readdirSync(omoRoot, { recursive: true });

    const registry = new OmOSourceRegistry({ stateDir: hostStateDir });
    const source = registry.register({ id: "fixture-src", rootDir: omoRoot, label: "QA Fixture" });
    expect(registry.get("fixture-src")).toEqual({ ok: true, source });
    expect(registry.readText("fixture-src", "sessions/s1.jsonl")).toBe('{"type":"session","id":"s1"}\n');
    expect(readdirSync(omoRoot, { recursive: true })).toEqual(beforeSourceFiles);

    const reloaded = new OmOSourceRegistry({ stateDir: hostStateDir });
    expect(reloaded.get("fixture-src").ok).toBe(true);
    expect(readFileSync(join(hostStateDir, "dashboard-sources.json"), "utf8")).toContain("fixture-src");
  });

  test("rejects parent traversal, prefix-sibling paths, and symlink/junction escapes with EACCES reading zero external bytes", () => {
    const parent = tempDir("omo-guard-");
    const omoRoot = join(parent, "omo-root");
    const sibling = join(parent, "omo-root-evil");
    mkdirSync(join(omoRoot, "sessions"), { recursive: true });
    mkdirSync(sibling, { recursive: true });
    const secretFile = join(sibling, "secret.jsonl");
    writeFileSync(secretFile, "EXTERNAL_SECRET_MUST_NEVER_BE_READ\n", "utf8");

    const escapeLink = join(omoRoot, "sessions", "escape-dir");
    symlinkSync(sibling, escapeLink, process.platform === "win32" ? "junction" : "dir");

    const registry = new OmOSourceRegistry();
    const source = registry.register({ id: "guarded", rootDir: omoRoot });

    expect(isContainedPath(source.canonicalRoot, `${source.canonicalRoot}-evil`)).toBe(false);
    for (const badPath of ["../omo-root-evil/secret.jsonl", secretFile, "sessions/escape-dir/secret.jsonl"]) {
      let caught: unknown;
      try {
        registry.readText("guarded", badPath);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(DashboardSourceError);
      expect((caught as DashboardSourceError).code).toBe("EACCES");
    }
  });

  test("allows an internal symlink/junction that stays within the registered root", () => {
    const omoRoot = tempDir("omo-internal-");
    mkdirSync(join(omoRoot, "real-sessions"), { recursive: true });
    writeFileSync(join(omoRoot, "real-sessions", "ok.jsonl"), "ok\n", "utf8");
    symlinkSync(
      join(omoRoot, "real-sessions"),
      join(omoRoot, "alias-sessions"),
      process.platform === "win32" ? "junction" : "dir",
    );

    const registry = new OmOSourceRegistry();
    registry.register({ id: "internal", rootDir: omoRoot });
    expect(registry.readText("internal", "alias-sessions/ok.jsonl")).toBe("ok\n");
  });

  test("registerOrReuse reuses identical canonical roots and disambiguates distinct roots without overwriting", () => {
    const rootA = tempDir("omo-reuse-a-");
    const rootB = tempDir("omo-reuse-b-");
    const stateDir = tempDir("omo-reuse-state-");
    const registry = new OmOSourceRegistry({ stateDir });

    const first = registry.registerOrReuse({ preferredId: "omo", rootDir: rootA, label: "OmO A" });
    const again = registry.registerOrReuse({ preferredId: "omo", rootDir: rootA, label: "OmO A again" });
    const second = registry.registerOrReuse({ preferredId: "omo", rootDir: rootB, label: "OmO B" });

    expect(first.id).toBe("omo");
    expect(again).toEqual(first);
    expect(second.id).toMatch(/^omo-[a-f0-9]{8}$/);
    expect(registry.list()).toHaveLength(2);
  });
});
