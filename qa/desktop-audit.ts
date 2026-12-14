#!/usr/bin/env bun
/**
 * Fail-fast pre-package, unpacked artifact, and AGPL-3.0/MIT compliance audit for `apps/desktop` (Todo 18).
 *
 * `electron-builder` warns on missing `extraResources` (`../web/dist`) instead of failing fast, so this guard
 * verifies required web/desktop/host outputs, AGPL-3.0-only workspace manifests, and third-party notices before
 * and after packaging.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface DesktopAuditOptions {
  readonly repoRoot: string;
  readonly webDistDir?: string | undefined;
  readonly desktopDistDir?: string | undefined;
  readonly hostBinaryPath?: string | undefined;
  readonly unpackedDir?: string | undefined;
  readonly targetPlatform?: NodeJS.Platform | undefined;
  readonly targetArch?: string | undefined;
}

export interface DesktopAuditResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly checkedPackages: readonly string[];
  readonly checkedNotices: readonly string[];
}

const AGPL_WORKSPACE_PACKAGES = [
  "package.json",
  "apps/desktop/package.json",
  "apps/web/package.json",
  "apps/host/package.json",
  "packages/i18n/package.json",
  "packages/protocol/package.json",
  "packages/ui/package.json",
  "packages/crypto/package.json",
] as const;

const REQUIRED_NOTICE_FILES = [
  "LICENSE",
  "apps/web/public/THIRD-PARTY-NOTICES.txt",
  "packages/ui/NOTICES.md",
  "packages/ui/NOTICE",
  "packages/ghostty-wasm/NOTICE",
  "packages/protocol/schema/LICENSE",
  "packages/protocol/schema/NOTICE",
] as const;

function readJsonField(path: string, key: string): unknown {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  return typeof parsed === "object" && parsed !== null ? Reflect.get(parsed, key) : undefined;
}

function isNonEmptyFile(path: string): boolean {
  if (!existsSync(path)) return false;
  return statSync(path).isFile() && statSync(path).size > 0;
}

export function hostTargetDir(platform: NodeJS.Platform, arch: string): string {
  const osName = platform === "darwin" ? "mac" : platform === "win32" ? "win" : platform;
  return `${osName}-${arch}`;
}

export function auditDesktopPackaging(options: DesktopAuditOptions): DesktopAuditResult {
  const errors: string[] = [];
  const checkedPackages: string[] = [];
  const checkedNotices: string[] = [];
  const root = resolve(options.repoRoot);
  const platform = options.targetPlatform ?? process.platform;
  const arch = options.targetArch ?? process.arch;

  const webDistDir = resolve(options.webDistDir ?? join(root, "apps", "web", "dist"));
  const desktopDistDir = resolve(options.desktopDistDir ?? join(root, "apps", "desktop", "dist", "app"));
  const hostTarget = hostTargetDir(platform, arch);
  const hostExe = platform === "win32" ? "doriface-host.exe" : "doriface-host";
  const hostBinaryPath = resolve(
    options.hostBinaryPath ?? join(root, "apps", "desktop", "dist", "host", hostTarget, hostExe),
  );

  for (const required of [
    join(webDistDir, "index.html"),
    join(webDistDir, "THIRD-PARTY-NOTICES.txt"),
    join(desktopDistDir, "main.js"),
    join(desktopDistDir, "preload.cjs"),
    hostBinaryPath,
  ]) {
    if (!isNonEmptyFile(required)) {
      errors.push(`missing required build artifact: ${required}`);
    }
  }

  const rootLicensePath = join(root, "LICENSE");
  if (!isNonEmptyFile(rootLicensePath)) {
    errors.push(`missing root LICENSE: ${rootLicensePath}`);
  } else {
    const licenseText = readFileSync(rootLicensePath, "utf8");
    if (!licenseText.includes("GNU AFFERO GENERAL PUBLIC LICENSE") || !licenseText.includes("Version 3")) {
      errors.push(`root LICENSE is not GNU AGPLv3: ${rootLicensePath}`);
    }
  }

  for (const rel of AGPL_WORKSPACE_PACKAGES) {
    const pkgPath = join(root, rel);
    checkedPackages.push(rel);
    if (!isNonEmptyFile(pkgPath)) {
      errors.push(`missing package manifest: ${rel}`);
      continue;
    }
    const license = readJsonField(pkgPath, "license");
    if (license !== "AGPL-3.0-only") {
      errors.push(`${rel} declares license=${String(license)}, expected AGPL-3.0-only`);
    }
  }

  for (const rel of REQUIRED_NOTICE_FILES) {
    const noticePath = join(root, rel);
    checkedNotices.push(rel);
    if (!isNonEmptyFile(noticePath)) {
      errors.push(`missing required notice file: ${rel}`);
    }
  }
  const publicNotices = join(root, "apps", "web", "public", "THIRD-PARTY-NOTICES.txt");
  if (isNonEmptyFile(publicNotices)) {
    const text = readFileSync(publicNotices, "utf8");
    for (const marker of ["@pierre/diffs", "shiki", "Apache License, Version 2.0"]) {
      if (!text.includes(marker)) {
        errors.push(`THIRD-PARTY-NOTICES.txt is missing expected section marker: ${marker}`);
      }
    }
  }

  if (options.unpackedDir !== undefined) {
    const unpacked = resolve(options.unpackedDir);
    const desktopExe = platform === "win32" ? "Doriterm.exe" : "doriterm";
    for (const rel of [
      desktopExe,
      join("resources", "app.asar"),
      join("resources", "web", "index.html"),
      join("resources", "web", "THIRD-PARTY-NOTICES.txt"),
      join("resources", "bin", hostExe),
    ]) {
      const target = join(unpacked, rel);
      if (!isNonEmptyFile(target)) {
        errors.push(`missing unpacked desktop artifact: ${target}`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    checkedPackages,
    checkedNotices,
  };
}

function readArg(args: readonly string[], flag: string): string | undefined {
  const prefix = `${flag}=`;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (arg.startsWith(prefix)) return arg.slice(prefix.length);
    if (arg === flag) return args[i + 1];
  }
  return undefined;
}

if (import.meta.main) {
  const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const args = process.argv.slice(2);
  const result = auditDesktopPackaging({
    repoRoot: readArg(args, "--repo-root") ?? defaultRoot,
    webDistDir: readArg(args, "--web-dist"),
    desktopDistDir: readArg(args, "--desktop-dist"),
    hostBinaryPath: readArg(args, "--host-bin"),
    unpackedDir: readArg(args, "--unpacked-dir"),
  });
  if (!result.ok) {
    for (const error of result.errors) console.error(`desktop-audit FAIL: ${error}`);
    process.exit(1);
  }
  console.log(
    `desktop-audit PASS: ${result.checkedPackages.length} AGPL-3.0-only manifests, ${result.checkedNotices.length} notice files verified`,
  );
}
