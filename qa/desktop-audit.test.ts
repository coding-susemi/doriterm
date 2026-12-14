import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { auditDesktopPackaging } from "./desktop-audit.ts";

const REPO_ROOT = resolve(import.meta.dir, "..");
const scratchDirs: string[] = [];

function makeScratchRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "doriterm-audit-test-"));
  scratchDirs.push(dir);
  mkdirSync(join(dir, "apps", "web", "dist"), { recursive: true });
  mkdirSync(join(dir, "apps", "web", "public"), { recursive: true });
  mkdirSync(join(dir, "apps", "desktop", "dist", "app"), { recursive: true });
  mkdirSync(join(dir, "apps", "desktop", "dist", "host", "win-x64"), { recursive: true });
  mkdirSync(join(dir, "apps", "host"), { recursive: true });
  for (const pkg of ["i18n", "protocol", "ui", "crypto"]) {
    mkdirSync(join(dir, "packages", pkg), { recursive: true });
  }
  mkdirSync(join(dir, "packages", "ghostty-wasm"), { recursive: true });
  mkdirSync(join(dir, "packages", "protocol", "schema"), { recursive: true });

  writeFileSync(join(dir, "LICENSE"), "GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3, 19 November 2007\n");
  for (const rel of [
    "package.json",
    "apps/desktop/package.json",
    "apps/web/package.json",
    "apps/host/package.json",
    "packages/i18n/package.json",
    "packages/protocol/package.json",
    "packages/ui/package.json",
    "packages/crypto/package.json",
  ]) {
    writeFileSync(join(dir, rel), JSON.stringify({ name: rel, license: "AGPL-3.0-only" }));
  }

  cpSync(
    join(REPO_ROOT, "apps", "web", "public", "THIRD-PARTY-NOTICES.txt"),
    join(dir, "apps", "web", "public", "THIRD-PARTY-NOTICES.txt"),
  );
  cpSync(
    join(REPO_ROOT, "apps", "web", "public", "THIRD-PARTY-NOTICES.txt"),
    join(dir, "apps", "web", "dist", "THIRD-PARTY-NOTICES.txt"),
  );
  writeFileSync(join(dir, "apps", "web", "dist", "index.html"), "<!doctype html>");
  writeFileSync(join(dir, "apps", "desktop", "dist", "app", "main.js"), "export {};\n");
  writeFileSync(join(dir, "apps", "desktop", "dist", "app", "preload.cjs"), "module.exports = {};\n");
  writeFileSync(join(dir, "apps", "desktop", "dist", "host", "win-x64", "doriface-host.exe"), "stub");
  writeFileSync(join(dir, "packages", "ui", "NOTICES.md"), "notices");
  writeFileSync(join(dir, "packages", "ui", "NOTICE"), "notice");
  writeFileSync(join(dir, "packages", "ghostty-wasm", "NOTICE"), "notice");
  writeFileSync(join(dir, "packages", "protocol", "schema", "LICENSE"), "Apache-2.0");
  writeFileSync(join(dir, "packages", "protocol", "schema", "NOTICE"), "notice");
  return dir;
}

afterEach(() => {
  while (scratchDirs.length > 0) {
    const dir = scratchDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe("auditDesktopPackaging", () => {
  test("passes when web dist, desktop dist, host binary, and AGPL-3.0/MIT notices exist", () => {
    const dir = makeScratchRepo();
    const result = auditDesktopPackaging({
      repoRoot: dir,
      targetPlatform: "win32",
      targetArch: "x64",
    });
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
  });

  test("fails fast when apps/web/dist is missing before packaging", () => {
    const dir = makeScratchRepo();
    rmSync(join(dir, "apps", "web", "dist"), { recursive: true, force: true });
    const result = auditDesktopPackaging({
      repoRoot: dir,
      targetPlatform: "win32",
      targetArch: "x64",
    });
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("index.html"))).toBe(true);
  });

  test("fails fast when THIRD-PARTY-NOTICES.txt or AGPL-3.0-only license header is missing", () => {
    const dir = makeScratchRepo();
    rmSync(join(dir, "apps", "web", "public", "THIRD-PARTY-NOTICES.txt"));
    writeFileSync(
      join(dir, "packages", "i18n", "package.json"),
      JSON.stringify({ name: "@doriface/i18n", license: "UNLICENSED" }),
    );
    const result = auditDesktopPackaging({
      repoRoot: dir,
      targetPlatform: "win32",
      targetArch: "x64",
    });
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("THIRD-PARTY-NOTICES.txt"))).toBe(true);
    expect(result.errors.some((e) => e.includes("packages/i18n/package.json"))).toBe(true);
  });
});
