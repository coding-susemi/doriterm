#!/usr/bin/env bun
/**
 * Runs a command in the isolated QA environment of `.env.qa` (plan K-5 / IS-1): the pinned bun 1.4.5, its own
 * `BUN_INSTALL_CACHE_DIR`, the `doriterm-susemi-qa` profile, and scratch state/TMPDIR/user-data roots under the
 * workspace. It refuses to start when the bun that runs it, the cache dir or the profile are not the pinned values,
 * so PATH bun 1.4.0, a shared cache and the developer's default host can never leak into a QA build or test run.
 *
 *   bun qa/run-isolated.ts -- bun run typecheck
 *
 * It never signals a process it did not start: Ctrl-C stops only the command it spawned itself.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HC_VERSION_FLOOR, HC_VERSION_RECOMMENDED } from "../packages/protocol/src/hc-version.ts";
import {
  canonical,
  childEnvironment,
  hardenStateDirAcl,
  isolateDesktopCommand,
  IsolationRefused,
  qaHostStateDir,
} from "./isolation.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ENV_FILE = join(ROOT, ".env.qa");

const PINNED = {
  bun: "C:/Users/USER/orca/projects/doriterm-susemi/tools/bun-1.4.5/bun-windows-x64/bun.exe",
  cache: "C:/Users/USER/orca/projects/doriterm-susemi/tools/bun-cache",
  profile: "doriterm-susemi-qa",
  version: "1.4.5",
} as const;

function refuse(reason: string): never {
  console.error(`qa/run-isolated: refusing to run: ${reason}`);
  process.exit(1);
}

/** `.env.qa` as KEY=VALUE lines: comments, blank lines, one pair of quotes and `$NAME` references. */
function parseEnv(text: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const [index, raw] of text.split("\n").entries()) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const equals = line.indexOf("=");
    if (equals <= 0) refuse(`${ENV_FILE}:${index + 1}: not KEY=VALUE`);
    const key = line.slice(0, equals).trim();
    let value = line.slice(equals + 1).trim();
    if (value.length >= 2 && (value.startsWith('"') || value.startsWith("'")) && value.at(-1) === value[0]) {
      value = value.slice(1, -1);
    }
    value = value.replace(
      /\$\{([A-Z0-9_]+)\}|\$([A-Z0-9_]+)/g,
      (_, braced: string | undefined, bare: string | undefined) => {
        const name = braced ?? bare ?? "";
        const found = values.get(name);
        if (found === undefined) refuse(`${ENV_FILE}:${index + 1}: $${name} is not defined above it`);
        return found;
      },
    );
    values.set(key, value);
  }
  return values;
}

const env = parseEnv(readFileSync(ENV_FILE, "utf8"));
const value = (key: string): string => {
  const found = env.get(key);
  if (found === undefined || found === "") refuse(`${ENV_FILE} does not define ${key}`);
  return found;
};

const bunBin = value("BUN_BIN");
const cacheDir = value("BUN_INSTALL_CACHE_DIR");
const profile = value("DORITERM_PROFILE");
const qaRoot = value("DORITERM_QA_ROOT");
const stateDir = value("XDG_STATE_HOME");
const tmpDir = value("DORIFACE_QA_TMPDIR");
const userDataDir = value("DORIFACE_QA_USER_DATA");
const hcFloor = value("HC_VERSION_FLOOR");
const hcRecommended = value("HC_VERSION_RECOMMENDED");
const isolation = { bunBin, cacheDir, profile, stateRoot: stateDir, tmpDir, userDataDir, qaRoot };
const hostStateDir = qaHostStateDir(isolation.stateRoot, isolation.profile);

if (canonical(bunBin) !== canonical(PINNED.bun)) {
  refuse(`BUN_BIN=${bunBin} is not the pinned ${PINNED.bun}`);
}
if (canonical(process.execPath) !== canonical(PINNED.bun)) {
  refuse(`this bun is ${process.execPath}, not the pinned ${PINNED.bun} (PATH bun is not a QA toolchain)`);
}
if (Bun.version !== PINNED.version) refuse(`bun ${Bun.version} is running this script, not ${PINNED.version}`);
if (canonical(cacheDir) !== canonical(PINNED.cache)) {
  refuse(`BUN_INSTALL_CACHE_DIR=${cacheDir} is not the isolated ${PINNED.cache}`);
}
if (profile !== PINNED.profile) refuse(`DORITERM_PROFILE=${profile} is not the isolated ${PINNED.profile}`);
if (hcFloor !== HC_VERSION_FLOOR || hcRecommended !== HC_VERSION_RECOMMENDED) {
  refuse(
    `hc data ${hcFloor}/${hcRecommended} does not match packages/protocol/src/hc-version.ts ` +
      `${HC_VERSION_FLOOR}/${HC_VERSION_RECOMMENDED}`,
  );
}
const insideRepo = (path: string): boolean => canonical(path).startsWith(`${canonical(ROOT)}/`);
if (insideRepo(qaRoot) || insideRepo(stateDir) || insideRepo(tmpDir) || insideRepo(userDataDir)) {
  refuse(`scratch roots (DORITERM_QA_ROOT=${qaRoot}) must stay outside the repo source tree ${ROOT}`);
}

// An override of a pinned value is a refusal, never a silent fallback: the run would leave the isolation behind.
let childEnv: Record<string, string | undefined>;
try {
  childEnv = childEnvironment(process.env, isolation);
} catch (error) {
  if (error instanceof IsolationRefused) refuse(error.message);
  throw error;
}

mkdirSync(stateDir, { recursive: true });
mkdirSync(hostStateDir, { recursive: true });
mkdirSync(tmpDir, { recursive: true });
try {
  hardenStateDirAcl(hostStateDir);
  hardenStateDirAcl(tmpDir, { inheritToChildren: true });
} catch (error) {
  if (error instanceof IsolationRefused) refuse(error.message);
  throw error;
}
mkdirSync(userDataDir, { recursive: true });
mkdirSync(userDataDir, { recursive: true });
mkdirSync(cacheDir, { recursive: true });

// Bun drops the `--` separator: everything after the script path is the command.
const command = Bun.argv.slice(2);
if (command.length === 0) {
  console.error("usage: bun qa/run-isolated.ts -- <command> [args...]");
  console.error("  e.g. bun qa/run-isolated.ts -- bun run typecheck");
  process.exit(2);
}

let spawnCommand: string[];
try {
  spawnCommand = isolateDesktopCommand(command, isolation);
} catch (error) {
  if (error instanceof IsolationRefused) refuse(error.message);
  throw error;
}

console.log("qa/run-isolated: isolated environment");
console.log(`  bun                    ${bunBin} (bun ${Bun.version})`);
console.log(`  BUN_INSTALL_CACHE_DIR  ${cacheDir}`);
console.log(`  DORITERM_PROFILE       ${profile}`);
console.log(`  XDG_STATE_HOME         ${stateDir}`);
console.log(`  DORIFACE_HOST_STATE_DIR ${hostStateDir}`);
console.log(`  TMPDIR                 ${tmpDir}`);
console.log(`  user data              ${userDataDir}`);
console.log(`  hc                     floor ${hcFloor} / recommended ${hcRecommended}`);
console.log(`  command                ${spawnCommand.join(" ")}`);

const child = Bun.spawn(spawnCommand, { stdin: "inherit", stdout: "inherit", stderr: "inherit", env: childEnv });
// Only the process started above: no scan, no other pid, no signal to anything else.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => child.kill(signal));
}
process.exit(await child.exited);
