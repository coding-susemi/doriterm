/**
 * Isolation rules behind `qa/run-isolated.ts` (plan K-5 / IS-1): the child environment can never point at another
 * host's state, and a desktop/Electron command always gets the QA profile's `--user-data-dir`. Keeping these pure
 * lets the runner reject a stale shell and lets tests assert the exact child values without starting Electron.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, realpathSync } from "node:fs";
import { userInfo } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";

/** A QA run that would leave the isolated profile or scratch root: refuse, never fall back. */
export class IsolationRefused extends Error {
  override readonly name = "IsolationRefused";
}

export interface QaIsolation {
  readonly bunBin: string;
  readonly cacheDir: string;
  readonly profile: string;
  readonly stateRoot: string;
  readonly tmpDir: string;
  readonly userDataDir: string;
  readonly qaRoot: string;
}

/** One spelling of a path, so a Windows casing or separator difference is not a false refusal. */
export function canonical(path: string): string {
  try {
    return realpathSync.native(path).replaceAll("\\", "/").toLowerCase();
  } catch {
    return resolve(path).replaceAll("\\", "/").toLowerCase();
  }
}

export const win32AclCommand = (
  stateDir: string,
  principal?: string,
  options: { readonly inheritToChildren?: boolean } = {},
): readonly string[] => {
  const user =
    principal ??
    (process.env["USERDOMAIN"] && process.env["USERNAME"]
      ? `${process.env["USERDOMAIN"]}\\${process.env["USERNAME"]}`
      : userInfo().username);
  const perm = options.inheritToChildren ? "(OI)(CI)F" : "F";
  return [
    "icacls",
    resolve(stateDir),
    "/inheritance:r",
    "/grant:r",
    `${user}:${perm}`,
    `NT AUTHORITY\\SYSTEM:${perm}`,
    `BUILTIN\\Administrators:${perm}`,
  ];
};

export interface AclRunResult {
  readonly exitCode: number;
  readonly stderr: string;
}

export type AclRunner = (command: readonly string[]) => AclRunResult;

const defaultAclRunner: AclRunner = (command) => {
  const [bin, ...args] = command;
  if (bin === undefined) return { exitCode: 1, stderr: "missing ACL command" };
  const result = spawnSync(bin, args, { encoding: "utf8", windowsHide: true });
  return {
    exitCode: result.status ?? 1,
    stderr: (result.stderr || result.stdout || "").trim(),
  };
};

/**
 * Strips inherited Windows ACEs (such as `SUSEMI\CodexSandboxUsers:(RX)` or stale `%TEMP%` SIDs) from an
 * isolated `--state-dir` so `doriface-host` (`apps/host/src/state/win32/private-state.ts`) does not refuse startup
 * with exit code 3 (`startup-failed`). No-op on non-Windows hosts.
 */
export function hardenStateDirAcl(
  stateDir: string,
  options: {
    readonly platform?: NodeJS.Platform;
    readonly principal?: string;
    readonly inheritToChildren?: boolean;
    readonly run?: AclRunner;
  } = {},
): readonly string[] | null {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32") return null;
  mkdirSync(stateDir, { recursive: true });
  const command = win32AclCommand(
    stateDir,
    options.principal,
    options.inheritToChildren === undefined ? undefined : { inheritToChildren: options.inheritToChildren },
  );
  const result = (options.run ?? defaultAclRunner)(command);
  if (result.exitCode !== 0) {
    throw new IsolationRefused(
      `failed to strip inherited Windows ACLs on ${stateDir} (exit ${result.exitCode}): ${result.stderr}`,
    );
  }
  return command;
}

/**
 * The host profile's own state dir, mirroring `apps/host/src/state/profile.ts` `profileStateDir`: the explicit
 * `$DORIFACE_HOST_STATE_DIR` must name this dir, not just the shared `$XDG_STATE_HOME` root, or the host skips the
 * profile and joins the default mesh.
 */
export const qaHostStateDir = (stateRoot: string, profile: string): string =>
  join(stateRoot, "doriface-host-profiles", profile);

function overrideRefusal(baseEnv: Readonly<Record<string, string | undefined>>, key: string, expected: string) {
  const found = baseEnv[key];
  return found !== undefined && found !== "" && canonical(found) !== canonical(expected)
    ? `environment ${key}=${found} overrides the isolated ${expected}`
    : undefined;
}

/** The environment every QA child runs with; an override of a pinned value is a refusal, never a silent fallback. */
export function childEnvironment(
  baseEnv: Readonly<Record<string, string | undefined>>,
  isolation: QaIsolation,
): Record<string, string | undefined> {
  const hostStateDir = qaHostStateDir(isolation.stateRoot, isolation.profile);
  const refused =
    overrideRefusal(baseEnv, "BUN_INSTALL_CACHE_DIR", isolation.cacheDir) ??
    overrideRefusal(baseEnv, "DORITERM_PROFILE", isolation.profile) ??
    overrideRefusal(baseEnv, "DORIFACE_HOST_STATE_DIR", hostStateDir);
  if (refused !== undefined) throw new IsolationRefused(refused);
  return {
    ...baseEnv,
    BUN_INSTALL_CACHE_DIR: isolation.cacheDir,
    DORITERM_PROFILE: isolation.profile,
    XDG_STATE_HOME: isolation.stateRoot,
    DORIFACE_HOST_STATE_DIR: hostStateDir,
    TMPDIR: isolation.tmpDir,
    TEMP: isolation.tmpDir,
    TMP: isolation.tmpDir,
    DORIFACE_QA_USER_DATA: isolation.userDataDir,
    // `bun run <script>` starts npm scripts through the first bun on PATH: put the pinned one there.
    PATH: `${dirname(isolation.bunBin)}${delimiter}${baseEnv["PATH"] ?? ""}`,
  };
}

const DESKTOP_BINARIES = new Set(["electron", "electron.exe", "doriterm", "doriterm.exe"]);
const USER_DATA_FLAG = "--user-data-dir";

/** Electron, a packaged Doriterm binary, or anything run from the desktop app. */
export function isDesktopCommand(command: readonly string[]): boolean {
  const isBuildOrRunner = command.some((argument) => {
    const normalized = argument.replaceAll("\\", "/").toLowerCase();
    return (
      normalized === "test:e2e" ||
      normalized === "build" ||
      normalized === "build:web" ||
      normalized === "build:host" ||
      normalized.split("/").includes("playwright")
    );
  });
  if (isBuildOrRunner) return false;
  return command.some((argument) => {
    const normalized = argument.replaceAll("\\", "/").toLowerCase();
    const segments = normalized.split("/");
    const base = segments.at(-1) ?? "";
    return DESKTOP_BINARIES.has(base) || segments.includes("electron") || normalized.includes("apps/desktop");
  });
}

const inside = (path: string, root: string): boolean => {
  const normalized = canonical(path);
  const prefix = canonical(root);
  return normalized === prefix || normalized.startsWith(`${prefix}/`);
};

/** A desktop command keeps its isolated user-data dir, or gets one appended; any other value is refused. */
export function isolateDesktopCommand(command: readonly string[], isolation: QaIsolation): string[] {
  if (!isDesktopCommand(command)) return [...command];
  if (!inside(isolation.userDataDir, isolation.qaRoot)) {
    throw new IsolationRefused(
      `desktop user data ${isolation.userDataDir} is not under the QA root ${isolation.qaRoot}`,
    );
  }
  let hasFlag = false;
  for (let index = 0; index < command.length; index += 1) {
    const argument = command[index] ?? "";
    const normalized = argument.toLowerCase();
    if (normalized === USER_DATA_FLAG) {
      const found = command[index + 1];
      if (found === undefined) throw new IsolationRefused(`desktop command has ${USER_DATA_FLAG} without a value`);
      if (canonical(found) !== canonical(isolation.userDataDir)) {
        throw new IsolationRefused(
          `desktop command has ${USER_DATA_FLAG}=${found}, not the isolated ${isolation.userDataDir}`,
        );
      }
      hasFlag = true;
      index += 1;
    } else if (normalized.startsWith(`${USER_DATA_FLAG}=`)) {
      const found = argument.slice(argument.indexOf("=") + 1);
      if (canonical(found) !== canonical(isolation.userDataDir)) {
        throw new IsolationRefused(
          `desktop command has ${USER_DATA_FLAG}=${found}, not the isolated ${isolation.userDataDir}`,
        );
      }
      hasFlag = true;
    }
  }
  return hasFlag ? [...command] : [...command, `${USER_DATA_FLAG}=${isolation.userDataDir}`];
}
