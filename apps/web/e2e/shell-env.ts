import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { delimiter, join, resolve } from "node:path";

function findWinBin(candidates: readonly string[], fallback: string): string {
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return fallback;
}

export const SH_BIN: string =
  process.platform === "win32"
    ? findWinBin(["C:\\Program Files\\Git\\bin\\sh.exe", "C:\\Program Files\\Git\\usr\\bin\\sh.exe"], "sh.exe")
    : "sh";

export const ENV_BIN: string =
  process.platform === "win32" ? findWinBin(["C:\\Program Files\\Git\\usr\\bin\\env.exe"], "env") : "env";

export function hcSocketForSession(session: string, dir: string): string {
  return process.platform === "win32" ? `\\\\.\\pipe\\doriface-e2e-${session}` : join(dir, "c.sock");
}

export function withGitToolPath(env: Readonly<Record<string, string | undefined>>): Record<string, string | undefined> {
  if (process.platform !== "win32") return { ...env };
  const next: Record<string, string | undefined> = {};
  let currentPath = "";
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === "path") {
      if (value) currentPath = currentPath ? `${currentPath}${delimiter}${value}` : value;
    } else if (key !== "HC_SOCKET" && key !== "HERDR_PANE_ID" && key !== "HERDR_SOCKET_PATH") {
      next[key] = value;
    }
  }
  const extra = ["C:\\Program Files\\Git\\usr\\bin", "C:\\Program Files\\Git\\bin"].filter((p) => existsSync(p));
  next["PATH"] = [...extra, currentPath].filter(Boolean).join(delimiter);
  return next;
}

export function createShortWinHostStateDir(tag: string): string | undefined {
  if (process.platform !== "win32") return undefined;
  const dir = resolve(join(homedir(), `dh-${process.pid}-${tag}`));
  mkdirSync(dir, { recursive: true });
  const user =
    process.env["USERDOMAIN"] && process.env["USERNAME"]
      ? `${process.env["USERDOMAIN"]}\\${process.env["USERNAME"]}`
      : userInfo().username;
  const res = spawnSync(
    "icacls",
    [dir, "/inheritance:r", "/grant:r", `${user}:F`, "NT AUTHORITY\\SYSTEM:F", "BUILTIN\\Administrators:F"],
    { encoding: "utf8", windowsHide: true },
  );
  if (res.status !== 0) {
    throw new Error(`failed to harden e2e host state dir ${dir}: ${res.stderr || res.stdout}`);
  }
  return dir;
}

/** A POSIX fixture shell, including after a login profile has replaced the inherited PS1 on macOS. */
export function shellEnv(dir: string): Readonly<Record<string, string>> {
  const rc = join(dir, "shellrc");
  writeFileSync(rc, "PS1='$ '\nunset PROMPT_COMMAND\n");
  return {
    SHELL: process.platform === "win32" ? SH_BIN : "/bin/sh",
    PS1: "$ ",
    ENV: rc,
    BASH_SILENCE_DEPRECATION_WARNING: "1",
  };
}
