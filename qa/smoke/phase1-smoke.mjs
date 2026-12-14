#!/usr/bin/env bun
/**
 * CP-1a Phase 1 smoke: real `doriface-host 0.1.60` + real `hc 0.1.22` in one isolated session.
 *
 * Exercises the cutover code itself, not mocks:
 *   susemi-dori   -> skills/dori-mode/scripts/src/backend.ts and panes.ts (launch, sendVerified, read, close)
 *   omo-briefing  -> src/term-tab.mjs (readTab, focusTerminal against the herdr-app and doriterm.ui docs)
 *   Phase 1 bridge -> omo-herdr-dashboard-wt/cutover-bridge/bin/doriterm-dashboard-bridge.mjs
 *
 * Run through the isolated runner:
 *   bun qa/run-isolated.ts -- bun qa/smoke/phase1-smoke.mjs
 * Env it needs: HC_SESSION, XDG_STATE_HOME, DORITERM_PROFILE, DORIFACE_HOST_STATE_DIR (all set by run-isolated).
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { terminalBackend } from "../../../../susemi-dori-wt/dori-hc-cutover/skills/dori-mode/scripts/src/backend.ts";
import {
  listPanes,
  readScreen,
  sendVerified,
} from "../../../../susemi-dori-wt/dori-hc-cutover/skills/dori-mode/scripts/src/panes.ts";
import { realClock } from "../../../../susemi-dori-wt/dori-hc-cutover/skills/dori-mode/scripts/src/run.ts";
import { focusTerminal, readTab } from "../../../../piomo-briefing-wt/briefing-hc-cutover/src/term-tab.mjs";
import { hardenStateDirAcl } from "../isolation.ts";

const HOST = "C:/Users/USER/AppData/Local/Programs/@dorifacedesktop/resources/bin/doriface-host.exe";
const HC = "C:/Users/USER/AppData/Local/Programs/herdr-core/hc.exe";
const BRIDGE = "C:/Users/USER/orca/projects/omo-herdr-dashboard-wt/cutover-bridge/bin/doriterm-dashboard-bridge.mjs";
const QA_SCRATCH = "C:/Users/USER/orca/projects/doriterm-susemi/.qa/doriterm-susemi-qa/smoke";

const profile = process.env.DORITERM_PROFILE ?? "";
// run-isolated pins the QA profile; the isolated hc session is that same name (plan K-5, CP-1a).
// Windows reaches a core by session name alone, so a second run must use its own name.
const session = process.env.PHASE1_SMOKE_SESSION ?? process.env.HC_SESSION ?? profile;
const hostStateDir = process.env.DORIFACE_HOST_STATE_DIR ?? "";
const stateHome = process.env.XDG_STATE_HOME ?? "";

const failures = [];
const log = (line) => console.log(line);
const check = (name, ok, detail = "") => {
  log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` :: ${detail}` : ""}`);
  if (!ok) failures.push(`${name}${detail ? ` :: ${detail}` : ""}`);
};

if (!session || !hostStateDir || !stateHome || !profile) {
  console.error("phase1-smoke needs HC_SESSION, DORIFACE_HOST_STATE_DIR, XDG_STATE_HOME and DORITERM_PROFILE");
  process.exit(2);
}

mkdirSync(QA_SCRATCH, { recursive: true });
const runRoot = mkdtempSync(join(QA_SCRATCH, "run-"));
// Windows AF_UNIX caps a socket path near 108 bytes, so the host's control socket needs a short state root.
// A direct child of the user's home: its parent's explicit ACE bounds the namespace check, and the path stays under
// the Windows AF_UNIX socket limit. Its own state home keeps this run's hc core apart from every other one.
const shortState = `C:/Users/USER/dhqa-${process.pid}`;
hardenStateDirAcl(shortState);
const runStateHome = `${shortState}/state`;
const doriState = join(runRoot, "dori-state");
const briefingState = join(runRoot, "briefing-state");
mkdirSync(doriState, { recursive: true });
mkdirSync(briefingState, { recursive: true });

// The smoke must never inherit a herdr pane's socket, tab or terminal: this run proves the herdr-free path.
const baseEnv = { ...process.env };
for (const key of [
  "HERDR_ENV",
  "HERDR_PANE_ID",
  "HERDR_SOCKET_PATH",
  "HERDR_TAB_ID",
  "HERDR_BIN_PATH",
  "HC_SOCKET",
  "HC_TERMINAL_ID",
]) {
  delete baseEnv[key];
}

const childEnv = {
  ...baseEnv,
  HC_SESSION: session,
  HC_BIN_PATH: HC,
  DORI_STATE_DIR: doriState,
  OMO_BRIEFING_STATE_DIR: briefingState,
  XDG_STATE_HOME: runStateHome,
};
// DORIFACE_HOST_STATE_DIR outranks --state-dir, so the host child gets the short isolated state root instead.
const hostEnv = { ...childEnv, DORIFACE_HOST_STATE_DIR: shortState };

const runner = (argv) =>
  new Promise((resolve) => {
    const [bin, ...args] = argv;
    if (bin === undefined) {
      resolve({ code: 127, out: "", err: "empty argv" });
      return;
    }
    const child = spawn(bin, args, { env: childEnv, windowsHide: true });
    let out = "";
    let err = "";
    child.stdout?.on("data", (chunk) => (out += String(chunk)));
    child.stderr?.on("data", (chunk) => (err += String(chunk)));
    child.on("error", (error) => resolve({ code: 127, out, err: `${err}${String(error)}` }));
    child.on("close", (code) => resolve({ code: code ?? 1, out, err }));
  });

const execFileOf = (file, args, options, callback) => {
  const child = spawn(file, args, { ...options, env: options?.env ?? childEnv, windowsHide: true });
  let out = "";
  child.stdout?.on("data", (chunk) => (out += String(chunk)));
  child.on("close", (code) => callback(code === 0 ? null : new Error(`exit ${code}`), out));
  child.on("error", (error) => callback(error, out));
  return child;
};

const hcRpc = (method, params) =>
  new Promise((resolve, reject) => {
    const child = spawn(HC, ["connect"], { env: childEnv, windowsHide: true });
    let pending = "";
    let answered = false;
    const settle = (line) => {
      if (answered || line.trim() === "") return;
      let reply;
      try {
        reply = JSON.parse(line);
      } catch {
        return;
      }
      if (reply.id !== 1) return;
      answered = true;
      child.stdin?.end();
      if (reply.error !== undefined) reject(new Error(`${method}: ${reply.error.message ?? "error"}`));
      else resolve(reply.result);
    };
    child.stdout?.on("data", (chunk) => {
      pending += String(chunk);
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      lines.forEach(settle);
    });
    const guard = setTimeout(() => {
      if (!answered) {
        answered = true;
        child.kill();
        reject(new Error(`${method}: no reply in 5000ms`));
      }
    }, 5000);
    child.on("close", () => {
      clearTimeout(guard);
      if (!answered) reject(new Error(`${method}: no reply`));
    });
    child.on("error", (error) => {
      clearTimeout(guard);
      if (!answered) reject(new Error(`${method}: ${String(error)}`));
    });
    child.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })}\n`);
  });

function livePids() {
  const ps = spawnSync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      "Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'herdr|hc\\.exe|Doriterm|doriface' } | Select-Object ProcessId,Name | ConvertTo-Json -Compress",
    ],
    { encoding: "utf8", windowsHide: true },
  );
  const text = ps.stdout.trim();
  const parsed = text === "" ? [] : JSON.parse(text);
  return (Array.isArray(parsed) ? parsed : [parsed]).map((p) => `${p.Name}:${p.ProcessId}`).toSorted();
}

const sessionStatus = () => {
  const probe = spawnSync(HC, ["server", "status", "--json"], { env: hostEnv, encoding: "utf8", windowsHide: true });
  try {
    return JSON.parse(probe.stdout);
  } catch {
    return null;
  }
};

const busy = sessionStatus();
if (busy !== null && busy.live > 0) {
  if (process.env.PHASE1_SMOKE_RESET !== "1") {
    console.error(
      `phase1-smoke: session ${session} already has ${busy.live} live terminal(s) (pid ${busy.pid}); refusing to hijack it`,
    );
    process.exit(3);
  }
  spawnSync(HC, ["server", "stop"], { env: hostEnv, windowsHide: true });
}

const beforePids = livePids();
log(`live process snapshot before: ${beforePids.join(", ")}`);

const host = spawn(
  HOST,
  [
    "--local-only",
    "--no-resume",
    "--listen",
    "127.0.0.1:0",
    "--state-dir",
    shortState,
    "--session",
    session,
    "--print-token",
  ],
  { env: hostEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
);
const hostPid = host.pid ?? 0;

const ready = await new Promise((resolve, reject) => {
  let collected = "";
  const timer = setTimeout(() => reject(new Error(`host did not listen in 15s\n${collected}`)), 15_000);
  const pump = (stream) =>
    stream?.on("data", (chunk) => {
      collected += String(chunk);
      const match = collected.match(/listening on ws:\/\/127\.0\.0\.1:\d+\/v1\/hc \([^)\r\n]+\)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[0]);
      }
    });
  pump(host.stdout);
  pump(host.stderr);
  host.on("close", (code) => {
    clearTimeout(timer);
    reject(new Error(`host exited early (${code})\n${collected}`));
  });
});

check(
  "real doriface-host 0.1.60 serves hc 0.1.22 in the isolated session",
  ready.includes("hc 0.1.22") && ready.includes(`session ${session}`),
  ready,
);

const backend = terminalBackend(runner);
let created = "";
let tab = "";
await backend.launch(
  { key: "phase1-smoke", workspace: "qa", cwd: runRoot, argv: ["cmd.exe", "/k", "echo PHASE1_SMOKE_SHELL"] },
  async (target) => {
    if (target.pane) created = target.pane;
    if (target.tab) tab = target.tab;
  },
);
check("susemi-dori backend.launch created a real hc terminal", created !== "", `pane=${created} tab=${tab}`);

const listed = await listPanes(runner);
check(
  "susemi-dori backend.list sees the launched terminal",
  listed.some((p) => p.pane_id === created),
  `count=${listed.length}`,
);

const delivery = await sendVerified(runner, realClock, created, "echo PHASE1_SMOKE_SEND_OK");
check(
  "sendVerified submitted once and reported delivery",
  delivery === "delivered" || delivery === "unconfirmed",
  `result=${delivery}`,
);

// Reads settle over an unknown number of frames, so the attempts run in sequence on purpose.
const readUntilOutput = async () => {
  let seen = "";
  const attemptOnce = async (attempt) => {
    if (attempt >= 10) return "";
    await Bun.sleep(400);
    seen = await readScreen(runner, created, 40);
    return seen.includes("PHASE1_SMOKE_SEND_OK") ? seen : attemptOnce(attempt + 1);
  };
  return attemptOnce(0);
};
const screen = await readUntilOutput();
if (!screen.includes("PHASE1_SMOKE_SEND_OK")) {
  const all = await runner(["hc", "ls", "--all", "--json"]);
  const status = await runner(["hc", "server", "status", "--json"]);
  log(`diagnostic hc ls --all: ${all.out}${all.err}`);
  log(`diagnostic hc server status: ${status.out}${status.err}`);
}
check(
  "susemi-dori readScreen reads back the command output",
  screen.includes("PHASE1_SMOKE_SEND_OK"),
  `chars=${screen.length}`,
);

const tabId = "tb_smoke";
const versionOf = async (name) => {
  try {
    const doc = await hcRpc("doc.get", { name });
    return Number.isInteger(doc?.version) ? doc.version : 0;
  } catch {
    return 0;
  }
};

try {
  await hcRpc("doc.set", {
    name: "herdr-app",
    version: await versionOf("herdr-app"),
    value: {
      spaces: [
        {
          id: "spc_smoke",
          folder: "",
          tabs: [
            {
              id: tabId,
              name: "phase1-smoke",
              root: {
                id: "root_smoke",
                type: "row",
                children: [{ id: "p_smoke", type: "block", content: { terminal: created } }],
              },
            },
          ],
        },
      ],
    },
  });
} catch (error) {
  log(`diagnostic doc.set herdr-app failed: ${String(error)}`);
}
const afterSet = await hcRpc("doc.get", { name: "herdr-app" }).catch((error) => String(error));
log(`diagnostic herdr-app doc after set: ${JSON.stringify(afterSet).slice(0, 300)}`);

const tabInfo = await readTab({
  env: { ...childEnv, HC_TERMINAL_ID: created },
  execFile: execFileOf,
  includeId: true,
});
check(
  "omo-briefing readTab resolves the real terminal's tab label and number",
  tabInfo !== null && tabInfo.tabNumber === 1 && tabInfo.tabLabel === "phase1-smoke",
  JSON.stringify(tabInfo),
);

let focusError = null;
try {
  await focusTerminal(tabId, {
    env: { ...childEnv, HC_TERMINAL_ID: created },
    execFile: execFileOf,
    now: () => Date.now(),
  });
} catch (error) {
  focusError = error;
  log(`diagnostic focusTerminal failed: ${String(error)}`);
}

const uiDoc = await hcRpc("doc.get", { name: "doriterm.ui" });
check(
  "omo-briefing focusTerminal wrote the Doriterm focus for that pane",
  focusError === null &&
    uiDoc?.value?.focus?.pane === `local/${tabId}/p_smoke` &&
    uiDoc?.value?.focus?.by?.terminal === created,
  JSON.stringify(uiDoc?.value?.focus ?? null),
);

const sessionFile = join(runRoot, "session.jsonl");
writeFileSync(
  sessionFile,
  `${JSON.stringify({
    id: "leaf_smoke",
    parentId: null,
    type: "custom",
    customType: "senpi.todo-state",
    data: { schema: "v2", phases: [{ name: "Phase 1", tasks: [{ content: "CP-1a smoke", status: "completed" }] }] },
  })}\n`,
  "utf8",
);
const bridge = spawnSync(
  "node",
  [BRIDGE, "--session-file", sessionFile, "--leaf-id", "leaf_smoke", "--session", session, "--json"],
  {
    env: childEnv,
    encoding: "utf8",
    windowsHide: true,
  },
);
let bridgeSummary = {};
try {
  bridgeSummary = JSON.parse(bridge.stdout);
} catch {
  bridgeSummary = {};
}
check(
  "Phase 1 bridge renders the Todo summary with 0 herdr dependency",
  bridge.status === 0 && bridgeSummary.herdrRequired === false && bridgeSummary.todo?.counts?.completed === 1,
  `exit=${bridge.status}`,
);

const closed = await backend.close({ pane: created });
check("susemi-dori backend.close ends the smoke terminal", /closed/.test(closed), closed);

const spawnedHerdr = livePids().filter((p) => p.startsWith("herdr.exe:") && !beforePids.includes(p));
check("the smoke spawned no herdr.exe", spawnedHerdr.length === 0, spawnedHerdr.join(","));

spawnSync("taskkill", ["/PID", String(hostPid), "/T", "/F"], { windowsHide: true });
spawnSync(HC, ["server", "stop"], { env: childEnv, windowsHide: true });
await Bun.sleep(1500);

const afterPids = livePids();
const leaked = afterPids.filter((p) => !beforePids.includes(p));
check("live herdr/hc/Doriterm PIDs are identical before and after", leaked.length === 0, `leaked=${leaked.join(",")}`);

rmSync(runRoot, { recursive: true, force: true });
rmSync(shortState, { recursive: true, force: true });

log(`RESULT ${failures.length === 0 ? "PASS" : "FAIL"} (${failures.length} failure(s))`);
process.exit(failures.length === 0 ? 0 : 1);
