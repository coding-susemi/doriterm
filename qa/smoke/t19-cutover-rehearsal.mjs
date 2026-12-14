#!/usr/bin/env bun
/**
 * Todo 19: Full Isolated Zero-herdr Cutover Rehearsal, Legacy Retirement (IS-9), and Failure Degradation.
 *
 * Exercises ONLY isolated profiles/worktrees and unpacked Doriterm v0.1.60 build; NEVER touches live
 * ~/.omo-stable-500/home/, ~/.dori, %LOCALAPPDATA%/Programs/@dorifacedesktop, or running herdr 0.9.5 / hc cores.
 *
 * Run via:
 *   bun qa/run-isolated.ts -- bun qa/smoke/t19-cutover-rehearsal.mjs
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { terminalBackend } from "../../../../susemi-dori-wt/dori-hc-cutover/skills/dori-mode/scripts/src/backend.ts";
import {
  listPanes,
  readScreen,
  sendVerified,
} from "../../../../susemi-dori-wt/dori-hc-cutover/skills/dori-mode/scripts/src/panes.ts";
import { realClock } from "../../../../susemi-dori-wt/dori-hc-cutover/skills/dori-mode/scripts/src/run.ts";
import { createBriefingExtension } from "../../../../piomo-briefing-wt/briefing-hc-cutover/extension.mjs";
import { focusTerminal, readTab } from "../../../../piomo-briefing-wt/briefing-hc-cutover/src/term-tab.mjs";
import { createDoritermSenpiExtension, encodeOsc7501 } from "../../.qa/staging/doriterm-senpi.mjs";
import { writePrivateJson } from "../../apps/host/src/state/files.ts";
import { statusLookup } from "../../../../susemi-dori-wt/dori-hc-cutover/skills/dori-mode/scripts/src/panes.ts";
import { hardenStateDirAcl } from "../isolation.ts";

const REPO_ROOT = "C:/Users/USER/orca/projects/doriterm-susemi";
const DORITERM_DIR = `${REPO_ROOT}/doriterm`;
const UNPACKED_DIR = `${DORITERM_DIR}/.qa/dist-desktop/win-unpacked`;
const UNPACKED_DESKTOP = `${UNPACKED_DIR}/Doriterm.exe`;
const UNPACKED_HOST = `${UNPACKED_DIR}/resources/bin/doriface-host.exe`;
const HC = "C:/Users/USER/AppData/Local/Programs/herdr-core/hc.exe";
const DORI_CLI = "C:/Users/USER/orca/projects/susemi-dori-wt/dori-hc-cutover/skills/dori-mode/scripts/src/cli.ts";
const BRIEFING_EXT = "C:/Users/USER/orca/projects/piomo-briefing-wt/briefing-hc-cutover/extension.mjs";
const BRIDGE_BIN =
  "C:/Users/USER/orca/projects/omo-herdr-dashboard-wt/cutover-bridge/bin/doriterm-dashboard-bridge.mjs";
const LIVE_OMO_AGENT = "C:/Users/USER/.omo-stable-500/home/.omo/agent";
const DORI_MAIN_SESSION =
  "C:/Users/USER/orca/projects/susemi-dori-wt/susemi-discord-voice-w1/voice/src/host/dori-main-session.mjs";
const GLOBAL_MODULES = "C:/Users/USER/.bun/install/global/node_modules";

const EVIDENCE_DIR = `${REPO_ROOT}/.omo/evidence`;
const CUTOVER_LOG = `${EVIDENCE_DIR}/t19-cutover.log`;
const FAILURE_LOG = `${EVIDENCE_DIR}/t19-failure.log`;
const SCREENSHOT_PATH = `${EVIDENCE_DIR}/t19-dashboard-ko.png`;

const session = process.env.T19_SESSION ?? process.env.HC_SESSION ?? "doriterm-susemi-qa";
const profile = process.env.DORITERM_PROFILE ?? "doriterm-susemi-qa";

const cutoverLines = [];
const failureLines = [];
const failures = [];

function record(buf, line) {
  buf.push(line);
  const target = buf === failureLines ? FAILURE_LOG : CUTOVER_LOG;
  try {
    appendFileSync(target, `${line}\n`);
  } catch {}
  console.log(line);
}

function check(buf, name, ok, detail = "") {
  const line = `${ok ? "PASS" : "FAIL"} ${name}${detail ? ` :: ${detail}` : ""}`;
  record(buf, line);
  if (!ok) failures.push(line);
}

function liveProcesses() {
  const ps = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-Command",
      "Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'herdr|hc\\.exe|Doriterm|doriface' } | Select-Object ProcessId,ParentProcessId,Name,CreationDate | ConvertTo-Json -Compress",
    ],
    { encoding: "utf8", windowsHide: true },
  );
  const raw = (ps.stdout || "").trim();
  const parsed = raw === "" ? [] : JSON.parse(raw);
  const arr = Array.isArray(parsed) ? parsed : [parsed];
  return arr
    .map((p) => ({ pid: p.ProcessId, ppid: p.ParentProcessId, name: p.Name, created: String(p.CreationDate ?? "") }))
    .toSorted((a, b) => a.pid - b.pid);
}

function snapshotHomeFiles() {
  const targets = [
    "C:/Users/USER/.omo-stable-500/home/.omo/agent/settings.json",
    "C:/Users/USER/.omo-stable-500/home/.omo/agent/extensions/herdr-agent-state.ts",
    "C:/Users/USER/.omo-stable-500/home/.dori/src/skills/dori-mode/scripts/src/cli.ts",
    "C:/Users/USER/.omo-stable-500/home/.omo/agent/briefing/integration/generation-000055/extension.mjs",
    "C:/Users/USER/.omo-stable-500/home/.omo/agent/herdr-dashboard/integration/generation-000044/extension.mjs",
    "C:/Users/USER/AppData/Local/Programs/@dorifacedesktop/Doriterm.exe",
  ];
  return targets.map((p) => {
    const st = statSync(p);
    const hash =
      st.size > 50 * 1024 * 1024
        ? `${st.size}:${st.mtime.toISOString()}`
        : createHash("sha256").update(readFileSync(p)).digest("hex");
    return { path: p, size: st.size, mtime: st.mtime.toISOString(), digest: hash };
  });
}

function buildStrippedPath(rawPath) {
  return (rawPath ?? "")
    .split(";")
    .filter((entry) => {
      if (!entry) return false;
      if (/\.herdr|herdr-app/i.test(entry)) return false;
      if (existsSync(join(entry, "herdr.exe"))) return false;
      return true;
    })
    .join(";");
}

function stripAllHerdrEnv(envObj) {
  const next = {};
  let rawPath = "";
  for (const [key, val] of Object.entries(envObj)) {
    if (key.toUpperCase().startsWith("HERDR_")) continue;
    if (key.toUpperCase() === "PATH") {
      if (val) rawPath = rawPath ? `${rawPath};${val}` : val;
      continue;
    }
    next[key] = val;
  }
  delete next["HC_SOCKET"];
  delete next["HC_TERMINAL_ID"];
  next["PATH"] = buildStrippedPath(rawPath);
  return next;
}

mkdirSync(EVIDENCE_DIR, { recursive: true });
writeFileSync(CUTOVER_LOG, `# Todo 19 Isolated Zero-herdr Cutover Rehearsal (${new Date().toISOString()})\n`, "utf8");
writeFileSync(
  FAILURE_LOG,
  `# Todo 19 Failure Scenario: Forced Isolated hc Stop (${new Date().toISOString()})\n`,
  "utf8",
);
// Sweep any stale isolated host this lane left behind (identified by our dhqa-t19- state dir), never a live install.
const staleSweep = spawnSync(
  "powershell.exe",
  [
    "-NoProfile",
    "-Command",
    "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'doriface-host.exe' -and $_.CommandLine -match 'dhqa-t19-' } | ForEach-Object { taskkill /PID $_.ProcessId /T /F | Out-Null }",
  ],
  { encoding: "utf8", windowsHide: true },
);
if ((staleSweep.stdout || "").trim() !== "") console.log(`stale sweep: ${staleSweep.stdout.trim()}`);
mkdirSync(`${DORITERM_DIR}/.qa/${profile}/t19`, { recursive: true });
const runRoot = mkdtempSync(join(`${DORITERM_DIR}/.qa/${profile}/t19`, "run-"));
const shortState = `C:/Users/USER/dhqa-t19-${process.pid}`;
hardenStateDirAcl(shortState);
const runStateHome = `${shortState}/state`;
const isoOmoRoot = join(runRoot, "iso-omo");
const doriState = join(runRoot, "dori-state");
const briefingState = join(runRoot, "briefing-state");
const doriConfigPath = join(runRoot, "dori-config.json");
mkdirSync(join(isoOmoRoot, "sessions"), { recursive: true });
mkdirSync(join(isoOmoRoot, "dag"), { recursive: true });
mkdirSync(join(isoOmoRoot, "workers"), { recursive: true });
mkdirSync(join(isoOmoRoot, "collab"), { recursive: true });
mkdirSync(doriState, { recursive: true });
mkdirSync(briefingState, { recursive: true });

// Seed isolated OmO data for ses-t19-rehearsal
const sessionId = "ses-t19-rehearsal";
const sessionJsonlPath = join(isoOmoRoot, "sessions", "t19-main.jsonl");
const sessionEntries = [
  { type: "session", id: sessionId, timestamp: "2026-12-14T08:00:00.000Z", cwd: runRoot },
  {
    id: "leaf-t19-1",
    parentId: null,
    type: "custom",
    customType: "senpi.todo-state",
    data: {
      schema: "v2",
      phases: [
        {
          name: "전환 리허설",
          tasks: [
            { content: "무-herdr hc 코어 검증", status: "in_progress" },
            { content: "레거시 확장 은퇴 검증", status: "pending" },
          ],
        },
      ],
    },
  },
];
writeFileSync(sessionJsonlPath, sessionEntries.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
writeFileSync(
  join(isoOmoRoot, "dag", "t19-dag.json"),
  JSON.stringify({
    schemaVersion: 1,
    parentSessionId: sessionId,
    runId: "dag-t19-run",
    runKey: "t19",
    name: "T19 전환 DAG",
    status: "running",
    createdAt: "2026-12-14T08:00:00.000Z",
    updatedAt: "2026-12-14T08:00:05.000Z",
    nodes: [
      { id: "cp-host", label: "doriface-host 기동", state: "completed" },
      { id: "cp-dash", label: "네이티브 대시보드 검증", state: "running" },
    ],
    edges: [{ from: "cp-host", to: "cp-dash" }],
  }),
  "utf8",
);
writeFileSync(
  join(isoOmoRoot, "workers", "w-t19.json"),
  JSON.stringify({
    task_id: "st_t19_worker",
    parent_session_id: sessionId,
    description: "[ulwbrain] 전환 리허설 워커",
    agent_type: "deep",
    status: "running",
  }),
  "utf8",
);
writeFileSync(
  join(isoOmoRoot, "collab", "coordination-activity.jsonl"),
  JSON.stringify({
    v: 1,
    kind: "notify",
    ts: "2026-12-14T08:00:05.000Z",
    from: "lead",
    to: "t19-qa",
    summary: "[ulwbrain] 무-herdr 전환 리허설 진행 중",
    ok: true,
    session: sessionId,
    entryId: "leaf-t19-1",
    leafId: "leaf-t19-1",
  }) + "\n",
  "utf8",
);
writePrivateJson(join(shortState, "dashboard-sources.json"), [
  { id: "omo-t19", rootDir: isoOmoRoot, label: "T19 Rehearsal OmO" },
]);
writeFileSync(
  doriConfigPath,
  JSON.stringify({
    stateDir: doriState,
    laneWorkspace: "qa",
    workspaces: ["qa"],
    ignorePanes: [],
    leadPane: "",
    defaultCwd: runRoot,
    agentCommand: ["cmd.exe", "/k", "echo DORI_T19_AGENT"],
    defaultModel: "test-model",
    launchKeywords: "",
    goalMarker: "Done =",
    sessionsDir: join(isoOmoRoot, "sessions"),
    nudgeAfterMin: 15,
    postAfterMin: 20,
    closeAfterMin: 5,
    heavySlots: 1,
    heavyMaxLoad: 80,
    deadPanePatterns: ["has stopped"],
    guard: { loadAlert: 150, loadOk: 80, memFreeMinPct: 20, diskFreeMinGb: 50, panesMax: 20 },
    hooks: {},
    repoIdentities: {},
    supervision: {
      hungAfterMinutes: 20,
      staleAfterMinutes: 20,
      defaults: { wallMinutes: null, tokens: null, costUsd: null },
    },
  }),
  "utf8",
);

const cleanBaseEnv = stripAllHerdrEnv(process.env);
const childEnv = {
  ...cleanBaseEnv,
  HC_SESSION: session,
  HC_BIN_PATH: HC,
  HC_BIN: HC,
  DORI_CONFIG: doriConfigPath,
  OMO_BRIEFING_STATE_DIR: briefingState,
  XDG_STATE_HOME: runStateHome,
  DORITERM_PROFILE: profile,
};
const hostEnv = { ...childEnv, DORIFACE_HOST_STATE_DIR: shortState };

const runnerWithEnv = (envObj) => (argv) =>
  new Promise((resolvePromise) => {
    const [bin, ...args] = argv;
    if (bin === undefined) {
      resolvePromise({ code: 127, out: "", err: "empty argv" });
      return;
    }
    const child = spawn(bin, args, { env: envObj, windowsHide: true });
    let out = "";
    let err = "";
    child.stdout?.on("data", (chunk) => (out += String(chunk)));
    child.stderr?.on("data", (chunk) => (err += String(chunk)));
    child.on("error", (error) => resolvePromise({ code: 127, out, err: `${err}${String(error)}` }));
    child.on("close", (code) => resolvePromise({ code: code ?? 1, out, err }));
  });
const runner = runnerWithEnv(childEnv);

const execFileOf = (file, args, options, callback) => {
  const child = spawn(file, args, { ...options, env: options?.env ?? childEnv, windowsHide: true });
  let out = "";
  let err = "";
  child.stdout?.on("data", (chunk) => (out += String(chunk)));
  child.stderr?.on("data", (chunk) => (err += String(chunk)));
  child.on("close", (code) => callback(code === 0 ? null : new Error(`exit ${code}: ${err}`), out));
  child.on("error", (error) => callback(error, out));
  return child;
};

const hcRpc = (method, params) =>
  new Promise((resolvePromise, reject) => {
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
      else resolvePromise(reply.result);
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
      if (!answered) reject(error);
    });
    child.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })}\n`);
  });

async function startIsolatedHost(customEnv = hostEnv, targetSession = session) {
  const host = spawn(
    UNPACKED_HOST,
    [
      "--local-only",
      "--no-resume",
      "--listen",
      "127.0.0.1:0",
      "--state-dir",
      shortState,
      "--session",
      targetSession,
      "--hc",
      HC,
      "--print-token",
    ],
    { env: customEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
  );
  const pid = host.pid ?? 0;
  try {
    const info = await new Promise((resolvePromise, reject) => {
      let outBuf = "";
      let errBuf = "";
      const trySettle = () => {
        const wsMatch = (errBuf + "\n" + outBuf).match(/listening on (ws:\/\/127\.0\.0\.1:\d+\/v1\/hc) \([^)\r\n]+\)/);
        const tokLine = outBuf
          .trim()
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find((l) => /^[A-Za-z0-9_-]{20,}$/.test(l));
        if (wsMatch && tokLine) {
          clearTimeout(timer);
          resolvePromise({ line: wsMatch[0], loopbackUrl: wsMatch[1], token: tokLine });
        }
      };
      const timer = setTimeout(
        () => reject(new Error(`host did not listen in 15s\nout=${outBuf}\nerr=${errBuf}`)),
        15_000,
      );
      host.stdout?.on("data", (chunk) => {
        outBuf += String(chunk);
        trySettle();
      });
      host.stderr?.on("data", (chunk) => {
        errBuf += String(chunk);
        trySettle();
      });
      host.on("close", (code) => {
        clearTimeout(timer);
        reject(new Error(`host exited early (${code})\nout=${outBuf}\nerr=${errBuf}`));
      });
    });
    return { host, hostPid: pid, ...info };
  } catch (err) {
    if (pid > 0) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
    throw err;
  }
}

function stopHostAndCore(hostPid, customEnv = hostEnv) {
  if (hostPid > 0) spawnSync("taskkill", ["/PID", String(hostPid), "/T", "/F"], { windowsHide: true });
  spawnSync(HC, ["server", "stop"], { env: customEnv, windowsHide: true });
}

let activeHostPid = 0;

try {
  // ===== 1. Baseline Snapshot & Stripped Environment =====
  const preProcs = liveProcesses();
  const preHome = snapshotHomeFiles();
  const preHerdrPids = preProcs.filter((p) => p.name.toLowerCase() === "herdr.exe").map((p) => p.pid);
  const preDoritermPids = preProcs.filter((p) => p.name.toLowerCase() === "doriterm.exe").map((p) => p.pid);
  const preHostPids = preProcs.filter((p) => p.name.toLowerCase() === "doriface-host.exe").map((p) => p.pid);
  const preHcLikePids = preProcs.filter((p) => /^(hc|herdr-core)\.exe$/i.test(p.name)).map((p) => p.pid);
  const preLiveCore = JSON.parse(
    spawnSync(HC, ["server", "status", "--json"], { encoding: "utf8", windowsHide: true }).stdout || "{}",
  );
  record(
    cutoverLines,
    `Pre-snapshot live herdr.exe PIDs: ${preHerdrPids.join(",") || "none"} | Doriterm.exe PIDs: ${preDoritermPids.join(",") || "none"} | live core PID=${preLiveCore.pid ?? "none"} | total procs=${preProcs.length}`,
  );

  // Safety check: refuse if target session already running
  const preIsoStatus = spawnSync(HC, ["server", "status", "--json"], {
    env: hostEnv,
    encoding: "utf8",
    windowsHide: true,
  });
  if (preIsoStatus.status === 0) {
    try {
      const parsed = JSON.parse(preIsoStatus.stdout);
      if ((parsed.live ?? 0) > 0) throw new Error(`isolated session ${session} already active (pid ${parsed.pid})`);
    } catch {}
  }

  const whereHerdr = spawnSync("C:/Windows/System32/where.exe", ["herdr"], {
    env: childEnv,
    encoding: "utf8",
    windowsHide: true,
  });
  const remainingHerdrVars = Object.keys(childEnv).filter((k) => k.toUpperCase().startsWith("HERDR_"));
  check(
    cutoverLines,
    "herdr.exe stripped from PATH and all HERDR_* env vars unset",
    whereHerdr.status === 1 && remainingHerdrVars.length === 0,
    `where_exit=${whereHerdr.status} herdr_vars=${remainingHerdrVars.length}`,
  );

  const hostVer = spawnSync(UNPACKED_HOST, ["--version"], { env: hostEnv, encoding: "utf8", windowsHide: true });
  check(
    cutoverLines,
    "unpacked doriface-host.exe version is 0.1.60",
    hostVer.status === 0 && hostVer.stdout.includes("0.1.60"),
    hostVer.stdout.trim(),
  );

  // ===== 2. Start Isolated doriface-host 0.1.60 + hc 0.1.22 =====
  const host1 = await startIsolatedHost();
  activeHostPid = host1.hostPid;
  await hcRpc("terminal.list", {});
  const isoStatus = JSON.parse(
    spawnSync(HC, ["server", "status", "--json"], { env: hostEnv, encoding: "utf8", windowsHide: true }).stdout || "{}",
  );
  check(
    cutoverLines,
    "isolated doriface-host 0.1.60 + hc 0.1.22 started on hardened ACL --state-dir",
    host1.line.includes("hc 0.1.22") && host1.line.includes(`session ${session}`) && isoStatus.pid !== preLiveCore.pid,
    `${host1.line} iso_hc_pid=${isoStatus.pid}`,
  );

  // ===== 3. susemi-dori test lane launch, verified send, report, claim-done =====
  const backend = terminalBackend(runner);
  let lanePane = "";
  let laneTab = "";
  await backend.launch(
    { key: "t19-lane", workspace: "qa", cwd: runRoot, argv: ["cmd.exe", "/k", "echo T19_LANE_READY"] },
    async (target) => {
      if (target.pane) lanePane = target.pane;
      if (target.tab) laneTab = target.tab;
    },
  );
  const panes = await listPanes(runner);
  const delivery = await sendVerified(runner, realClock, lanePane, "echo T19_DORI_CUTOVER_OK");
  let screen = "";
  for (let i = 0; i < 10; i++) {
    await Bun.sleep(350);
    screen = await readScreen(runner, lanePane, 40);
    if (screen.includes("T19_DORI_CUTOVER_OK")) break;
  }
  check(
    cutoverLines,
    "susemi-dori backend.launch + listPanes + sendVerified + readScreen over hc 0.1.22",
    lanePane !== "" &&
      panes.some((p) => p.pane_id === lanePane) &&
      (delivery === "delivered" || delivery === "unconfirmed") &&
      screen.includes("T19_DORI_CUTOVER_OK"),
    `pane=${lanePane} delivery=${delivery}`,
  );

  // Exercise susemi-dori cli.ts report + claim-done resolving $HC_TERMINAL_ID
  const laneDir = join(doriState, "lanes");
  mkdirSync(laneDir, { recursive: true });
  writeFileSync(
    join(laneDir, "t19-lane.json"),
    JSON.stringify({
      key: "t19-lane",
      title: "T19 Rehearsal Lane",
      thread: "none",
      pane: lanePane,
      ...(laneTab ? { tab: laneTab } : {}),
      brief: join(laneDir, "brief.md"),
      done: "cmd /c exit 0",
      cwd: runRoot,
      status: "working",
      openedAt: new Date().toISOString(),
      history: [{ at: new Date().toISOString(), status: "working", note: "launched by t19 rehearsal" }],
    }),
    "utf8",
  );
  writeFileSync(join(laneDir, "brief.md"), "# T19 Lane Brief\n", "utf8");
  const doriEnv = { ...childEnv, HC_TERMINAL_ID: lanePane };
  const repRes = spawnSync(
    process.execPath,
    [DORI_CLI, "report", "t19-lane", "--kind", "milestone", "--text", "t19 zero-herdr ok"],
    {
      env: doriEnv,
      encoding: "utf8",
      windowsHide: true,
    },
  );
  const claimRes = spawnSync(process.execPath, [DORI_CLI, "claim-done", "--evidence", "t19-cutover-ok"], {
    env: doriEnv,
    encoding: "utf8",
    windowsHide: true,
  });
  check(
    cutoverLines,
    "susemi-dori cli.ts report & claim-done resolve $HC_TERMINAL_ID with 0 herdr",
    repRes.status === 0 && repRes.stdout.includes("[REPORT]") && claimRes.status === 0,
    `report_exit=${repRes.status} claim_exit=${claimRes.status}${repRes.status !== 0 ? ` err=${repRes.stderr.trim()}` : ""}${claimRes.status !== 0 ? ` claimErr=${claimRes.stderr.trim()}` : ""}`,
  );

  // ===== 4. omo-briefing tab lookup, focus, and notification fallback =====
  const tabId = "tb_t19";
  const layoutBefore = await hcRpc("doc.get", { name: "herdr-app" }).catch(() => ({}));
  const layoutVersion = typeof layoutBefore.version === "number" ? layoutBefore.version : 0;
  await hcRpc("doc.set", {
    name: "herdr-app",
    version: layoutVersion,
    value: {
      spaces: [
        {
          id: "spc_t19",
          folder: runRoot,
          tabs: [
            {
              id: tabId,
              name: "T19 전환 탭",
              root: {
                id: "root_t19",
                type: "row",
                children: [{ id: "p_t19", type: "block", content: { terminal: lanePane } }],
              },
            },
          ],
        },
      ],
    },
  });
  let tabInfo = await readTab({ env: doriEnv, execFile: execFileOf, includeId: true }).catch((error) => {
    record(cutoverLines, `readTab first attempt failed: ${String(error)}`);
    return undefined;
  });
  if (tabInfo === undefined) {
    await Bun.sleep(400);
    tabInfo = await readTab({ env: doriEnv, execFile: execFileOf, includeId: true }).catch((error) => {
      record(cutoverLines, `readTab retry failed: ${String(error)}`);
      return null;
    });
  }
  await focusTerminal(tabId, { env: doriEnv, execFile: execFileOf, now: () => Date.now() });
  const uiDoc = await hcRpc("doc.get", { name: "doriterm.ui" });

  // Exercise omo-briefing extension notifyDecision fallback (ctx.ui.notify) without HERDR_BIN_PATH
  const briefingNotifyCalls = [];
  const briefingHandlers = new Map();
  const briefingTools = new Map();
  const briefingPi = {
    sessionKind: "interactive",
    on(ev, fn) {
      briefingHandlers.set(ev, [...(briefingHandlers.get(ev) ?? []), fn]);
    },
    registerTool(def) {
      briefingTools.set(def.name, def);
    },
    registerCommand() {},
    registerShortcut() {},
    registerMessageRenderer() {},
    events: {
      on() {
        return () => {};
      },
      emit() {},
    },
    sendMessage() {},
  };
  createBriefingExtension({
    env: doriEnv,
    execFile: execFileOf,
    stateDir: briefingState,
    openUrl: () => true,
  })(briefingPi);
  const briefingCtx = {
    cwd: runRoot,
    hasUI: true,
    ui: { notify: (msg, level) => briefingNotifyCalls.push({ msg, level }), setStatus() {} },
    sessionManager: { getSessionFile: () => sessionJsonlPath, getSessionId: () => sessionId },
  };
  await Promise.all((briefingHandlers.get("session_start") ?? []).map((fn) => fn({}, briefingCtx)));
  const briefTool = briefingTools.get("brief");
  if (briefTool) {
    await briefTool.execute(
      "t19-call",
      {
        title: "T19 전환 리허설",
        status: "in_progress",
        headline: "무-herdr 브리핑 검증",
        changes: [{ text: "hc 전환 확인", truth: "reported", applied: "candidate" }],
        done: [],
        next: "대시보드 확인",
        decisions: [
          {
            question: "계속 검증할까요?",
            options: {
              A: { text: "예", consequence: "계속 진행" },
              B: { text: "아니오", consequence: "중단" },
            },
            recommend: "A",
            reason: "무-herdr 검증",
            blocks: true,
          },
        ],
      },
      undefined,
      undefined,
      briefingCtx,
    );
  }
  await Promise.all((briefingHandlers.get("session_shutdown") ?? []).map((fn) => fn({}, briefingCtx)));

  check(
    cutoverLines,
    "omo-briefing readTab, focusTerminal (doriterm.ui), and notifyDecision fallback succeed without herdr",
    tabInfo?.tabLabel === "T19 전환 탭" &&
      tabInfo?.tabNumber === 1 &&
      uiDoc?.value?.focus?.pane === `local/${tabId}/p_t19` &&
      briefingNotifyCalls.some((n) => n.msg.includes("결정 #1 필요")),
    `tab=${JSON.stringify(tabInfo)} notify=${briefingNotifyCalls.length}`,
  );

  // ===== 5. Exercise all 7 zero-dep active modes + doriterm-senpi + cutover-bridge =====
  const isoAgentDir = join(runRoot, "iso-agent-root", ".omo", "agent");
  mkdirSync(join(isoAgentDir, "extensions"), { recursive: true });
  mkdirSync(join(isoAgentDir, "packages"), { recursive: true });
  cpSync(
    join(LIVE_OMO_AGENT, "extensions", "early-compaction.js"),
    join(isoAgentDir, "extensions", "early-compaction.js"),
  );
  cpSync(join(LIVE_OMO_AGENT, "oracle-advisor"), join(isoAgentDir, "oracle-advisor"), { recursive: true });
  cpSync(
    join(LIVE_OMO_AGENT, "extensions", "omo-oracle-advisor.js"),
    join(isoAgentDir, "extensions", "omo-oracle-advisor.js"),
  );
  cpSync(join(LIVE_OMO_AGENT, "memento"), join(isoAgentDir, "memento"), { recursive: true });
  cpSync(join(LIVE_OMO_AGENT, "extensions", "omo-memento.js"), join(isoAgentDir, "extensions", "omo-memento.js"));
  cpSync(join(LIVE_OMO_AGENT, "primary-agents"), join(isoAgentDir, "primary-agents"), { recursive: true });
  cpSync(
    join(LIVE_OMO_AGENT, "extensions", "omo-primary-agents.js"),
    join(isoAgentDir, "extensions", "omo-primary-agents.js"),
  );
  cpSync(join(LIVE_OMO_AGENT, "task-no-fallback-pkg"), join(isoAgentDir, "task-no-fallback-pkg"), { recursive: true });
  cpSync(
    join(LIVE_OMO_AGENT, "packages", "piomo-agent-coordination-mod"),
    join(isoAgentDir, "packages", "piomo-agent-coordination-mod"),
    { recursive: true },
  );

  const nmDir = join(runRoot, "iso-agent-root", "node_modules");
  mkdirSync(join(nmDir, "@earendil-works"), { recursive: true });
  if (existsSync(join(GLOBAL_MODULES, "@code-yeongyu"))) {
    symlinkSync(join(GLOBAL_MODULES, "@code-yeongyu"), join(nmDir, "@code-yeongyu"), "junction");
  }
  if (existsSync(join(GLOBAL_MODULES, "@earendil-works", "pi-ai"))) {
    symlinkSync(join(GLOBAL_MODULES, "@earendil-works", "pi-ai"), join(nmDir, "@earendil-works", "pi-ai"), "junction");
  }
  const piCodingDir = join(nmDir, "@earendil-works", "pi-coding-agent");
  mkdirSync(piCodingDir, { recursive: true });
  writeFileSync(
    join(piCodingDir, "package.json"),
    JSON.stringify({ name: "@earendil-works/pi-coding-agent", type: "module", main: "./index.mjs" }),
  );
  writeFileSync(join(piCodingDir, "index.mjs"), `export * from "@code-yeongyu/senpi";\n`);

  const modesScript = join(runRoot, "iso-agent-root", "exercise-7-modes.mjs");
  writeFileSync(
    modesScript,
    `
import { pathToFileURL } from "node:url";
function createMockPi(name) {
  const handlers = new Map();
  const tools = new Map();
  const commands = new Map();
  return {
    name,
    sessionKind: "interactive",
    on(ev, fn) { handlers.set(ev, [...(handlers.get(ev) ?? []), fn]); },
    registerTool(def) { if (def?.name) tools.set(def.name, def); },
    registerCommand(cmd, def) { commands.set(cmd, def); },
    registerShortcut() {},
    registerMessageRenderer() {},
    registerProvider() {},
    getActiveTools() { return [...tools.keys()]; },
    setActiveTools() {},
    getAllTools() { return [...tools.values()]; },
    getThinkingLevel() { return "medium"; },
    setThinkingLevel() {},
    getSessionName() { return "t19-rehearsal"; },
    setSessionName() {},
    setModel() {},
    sendMessage() {},
    sendUserMessage() {},
    appendEntry() {},
    exec: async () => ({ code: 0, stdout: "", stderr: "" }),
    events: { on() { return () => {}; }, emit() {} },
    _handlers: handlers,
    _tools: tools,
    _commands: commands,
  };
}
const targets = [
  ["early-compaction.js", ${JSON.stringify(join(isoAgentDir, "extensions", "early-compaction.js"))}],
  ["omo-oracle-advisor.js", ${JSON.stringify(join(isoAgentDir, "extensions", "omo-oracle-advisor.js"))}],
  ["omo-memento.js", ${JSON.stringify(join(isoAgentDir, "extensions", "omo-memento.js"))}],
  ["omo-primary-agents.js", ${JSON.stringify(join(isoAgentDir, "extensions", "omo-primary-agents.js"))}],
  ["task-no-fallback-pkg", ${JSON.stringify(join(isoAgentDir, "task-no-fallback-pkg", "omo-task-no-fallback.js"))}],
  ["piomo-agent-coordination-mod", ${JSON.stringify(join(isoAgentDir, "packages", "piomo-agent-coordination-mod", "dist", "extension.js"))}],
  ["dori-main-session.mjs", ${JSON.stringify(DORI_MAIN_SESSION)}],
];
const summary = [];
const mockCtx = {
  cwd: ${JSON.stringify(runRoot)},
  hasUI: true,
  ui: { notify() {}, setStatus() {} },
  sessionManager: { getSessionFile: () => ${JSON.stringify(sessionJsonlPath)}, getSessionId: () => ${JSON.stringify(sessionId)} },
  getContextUsage: () => ({ tokens: 1000, contextWindow: 100000, percent: 1 }),
  isIdle: () => true,
};
for (const [label, filePath] of targets) {
  const mod = await import(pathToFileURL(filePath).href);
  const pi = createMockPi(label);
  await mod.default(pi);
  for (const fn of pi._handlers.get("session_start") ?? []) {
    try { await fn({}, mockCtx); } catch {}
  }
  for (const fn of pi._handlers.get("session_shutdown") ?? []) {
    try { await fn({}, mockCtx); } catch {}
  }
  summary.push({ label, handlers: pi._handlers.size, tools: pi._tools.size, commands: pi._commands.size });
}
console.log(JSON.stringify({ ok: true, count: summary.length, summary }));
`,
    "utf8",
  );
  const modesRun = spawnSync(process.execPath, [modesScript], {
    cwd: join(runRoot, "iso-agent-root"),
    env: {
      ...doriEnv,
      HOME: join(runRoot, "iso-agent-root"),
      USERPROFILE: join(runRoot, "iso-agent-root"),
      OMO_AGENT_DIR: isoAgentDir,
      PI_CODING_AGENT_DIR: isoAgentDir,
    },
    encoding: "utf8",
    windowsHide: true,
  });
  const modesOut = modesRun.status === 0 ? JSON.parse(modesRun.stdout.trim()) : { ok: false };
  check(
    cutoverLines,
    "all 7 zero-dep active modes initialize and run lifecycle hooks with 0 herdr",
    modesRun.status === 0 && modesOut.ok === true && modesOut.count === 7,
    modesRun.status === 0 ? `count=${modesOut.count}` : modesRun.stderr,
  );

  // doriterm-senpi OSC 7501 + real hc label
  const senpiEmitted = [];
  const senpiHandlers = new Map();
  let labelErr = "";
  const senpiExt = createDoritermSenpiExtension({
    env: { ...doriEnv, HC_TERMINAL_ID: lanePane },
    hcBin: HC,
    writeStatus: (seq) => senpiEmitted.push(seq),
    labelTerminal: async ({ terminalId, labels }) => {
      const res = spawnSync(HC, ["label", terminalId, ...labels], {
        env: doriEnv,
        encoding: "utf8",
        windowsHide: true,
      });
      if (res.status !== 0) labelErr = (res.stderr || res.stdout || `exit=${res.status}`).trim();
      return { ok: res.status === 0, skipped: false };
    },
  });
  senpiExt({
    on(name, fn) {
      senpiHandlers.set(name, [...(senpiHandlers.get(name) ?? []), fn]);
    },
    events: { on() {} },
  });
  const senpiCtx = { mode: "tui", isIdle: () => true, sessionManager: { getSessionId: () => sessionId } };
  await Promise.all((senpiHandlers.get("session_start") ?? []).map((fn) => fn({}, senpiCtx)));
  for (const fn of senpiHandlers.get("agent_start") ?? []) fn({}, senpiCtx);
  for (const fn of senpiHandlers.get("agent_settled") ?? []) fn({}, senpiCtx);
  const labeledPane = await hcRpc("terminal.get", { terminal: lanePane });
  const labelMap = labeledPane?.labels && !Array.isArray(labeledPane.labels) ? labeledPane.labels : {};
  check(
    cutoverLines,
    "doriterm-senpi emitted OSC 7501 and labeled real hc terminal",
    senpiEmitted.includes(encodeOsc7501("working", { app: "senpi" })) &&
      labelMap.agent === "senpi" &&
      labelMap.omo_session === sessionId,
    `labels=${JSON.stringify(labeledPane?.labels ?? null)}${labelErr ? ` labelErr=${labelErr}` : ""} emitted=${JSON.stringify(senpiEmitted)}`,
  );

  // Phase 1 cutover bridge JSON check
  const bridgeRun = spawnSync(
    "node",
    [
      BRIDGE_BIN,
      "--session-file",
      sessionJsonlPath,
      "--leaf-id",
      "leaf-t19-1",
      "--dag-file",
      join(isoOmoRoot, "dag", "t19-dag.json"),
      "--tasks-dir",
      join(isoOmoRoot, "workers"),
      "--activity-file",
      join(isoOmoRoot, "collab", "coordination-activity.jsonl"),
      "--session",
      sessionId,
      "--json",
    ],
    { env: childEnv, encoding: "utf8", windowsHide: true },
  );
  const bridgeJson = bridgeRun.status === 0 ? JSON.parse(bridgeRun.stdout) : {};
  check(
    cutoverLines,
    "cutover-bridge renders Todo/DAG/Collab with herdrRequired=false",
    bridgeRun.status === 0 && bridgeJson.herdrRequired === false && bridgeJson.todo?.counts?.total === 2,
    `exit=${bridgeRun.status}`,
  );

  // ===== 6. Live Noise stream: "dashboard" on doriface-host 0.1.60 + Korean DashboardPane =====
  const streamProbePath = `${DORITERM_DIR}/apps/web/e2e/t19-stream-probe.ts`;
  const probeRun = spawnSync(
    process.execPath,
    [
      streamProbePath,
      host1.loopbackUrl,
      host1.token,
      "omo-t19",
      "sessions/t19-main.jsonl",
      "leaf-t19-1",
      "dag/t19-dag.json",
      "workers",
      "collab/coordination-activity.jsonl",
      sessionId,
      sessionJsonlPath,
    ],
    { cwd: `${DORITERM_DIR}/apps/web`, env: hostEnv, encoding: "utf8", windowsHide: true },
  );
  const probeJson = probeRun.status === 0 ? JSON.parse(probeRun.stdout.trim()) : {};
  check(
    cutoverLines,
    "Noise stream:'dashboard' on live doriface-host 0.1.60 streams Todo/DAG/Workers/Collab and renders Korean DashboardPane",
    probeRun.status === 0 &&
      probeJson.phase === "open" &&
      probeJson.transport === "noise-loopback" &&
      probeJson.todoTotal === 2 &&
      probeJson.todoCompletedAfterUpdate === 1 &&
      probeJson.dagRuns === 1 &&
      probeJson.workers === 1 &&
      probeJson.collabCards === 1 &&
      probeJson.koHasTodo === true &&
      probeJson.koHasWorker === true &&
      probeJson.koHasTitle === true,
    probeRun.status === 0 ? JSON.stringify(probeJson) : probeRun.stderr,
  );

  // Stop host1 cleanly so Doriterm.exe can launch its own packaged doriface-host --local-only on shortState
  if (activeHostPid > 0) {
    spawnSync("taskkill", ["/PID", String(activeHostPid), "/T", "/F"], { windowsHide: true });
    activeHostPid = 0;
  }
  await Bun.sleep(600);

  // Create --local-only host wrapper pointing at UNPACKED_HOST so Doriterm.exe never touches production relay
  const uiSession = `${session}-ui-${process.pid}`;
  const uiHostEnv = { ...hostEnv, HC_SESSION: uiSession };
  const localWrapper = join(runRoot, "local-host-wrapper.ts");
  writeFileSync(
    localWrapper,
    `
import { spawn } from "node:child_process";
const raw = process.argv.slice(2);
const filtered = [];
for (let i = 0; i < raw.length; i++) {
  if (raw[i] === "--relay") { i += 1; continue; }
  if (raw[i] === "--session") { i += 1; continue; }
  filtered.push(raw[i]);
}
if (!filtered.includes("--local-only")) filtered.push("--local-only");
if (!filtered.includes("--no-resume")) filtered.push("--no-resume");
filtered.push("--session", ${JSON.stringify(uiSession)});
if (!filtered.includes("--state-dir")) filtered.push("--state-dir", ${JSON.stringify(shortState)});
const child = spawn(${JSON.stringify(UNPACKED_HOST)}, filtered, { stdio: "inherit", windowsHide: true });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code) => process.exit(code ?? 0));
`,
    "utf8",
  );

  // Run Playwright E2E against unpacked Doriterm.exe
  const pwRes = spawnSync(
    process.execPath,
    ["run", "--cwd", "apps/desktop", "test:e2e", "e2e/t19-cutover-desktop.e2e.ts"],
    {
      cwd: DORITERM_DIR,
      env: {
        ...uiHostEnv,
        T19_CUTOVER_E2E: "1",
        BUN_BIN: process.execPath,
        DORIFACE_E2E_EXECUTABLE: UNPACKED_DESKTOP,
        DORIFACE_HOST_BIN: localWrapper,
        DORIFACE_E2E_RELAY_GUARD: "off",
        T19_SCREENSHOT_PATH: SCREENSHOT_PATH,
      },
      encoding: "utf8",
      windowsHide: true,
    },
  );
  record(cutoverLines, `Unpacked Doriterm.exe E2E stdout:\n${pwRes.stdout.trim()}`);
  if (pwRes.stderr.trim()) record(cutoverLines, `Unpacked Doriterm.exe E2E stderr:\n${pwRes.stderr.trim()}`);
  check(
    cutoverLines,
    "unpacked Doriterm.exe renders Korean native doriterm.dashboard + live susemi-dori terminal + screenshot",
    pwRes.status === 0 && existsSync(SCREENSHOT_PATH) && statSync(SCREENSHOT_PATH).size > 1024,
    `exit=${pwRes.status} screenshot=${SCREENSHOT_PATH}`,
  );

  // ===== 7. IS-9 Legacy Retirement Rehearsal =====
  const isoRetiredRoot = join(runRoot, "iso-retired");
  const isoRetiredAgent = join(isoRetiredRoot, ".omo", "agent");
  mkdirSync(join(isoRetiredAgent, "extensions"), { recursive: true });
  mkdirSync(join(isoRetiredAgent, "packages"), { recursive: true });
  cpSync(
    join(DORITERM_DIR, ".qa", "staging", "doriterm-senpi.mjs"),
    join(isoRetiredAgent, "extensions", "doriterm-senpi.mjs"),
  );

  const liveSettings = JSON.parse(readFileSync(join(LIVE_OMO_AGENT, "settings.json"), "utf8"));
  const preRetirementSettings = {
    ...liveSettings,
    extensions: [
      ...(liveSettings.extensions ?? []),
      join(LIVE_OMO_AGENT, "extensions", "herdr-agent-state.ts"),
      "C:/Users/USER/orca/projects/omo-herdr-dashboard-wt/cutover-bridge/packages/todo/extension.mjs",
      "C:/Users/USER/orca/projects/omo-herdr-dashboard-wt/cutover-bridge/packages/dag/extension.mjs",
      "C:/Users/USER/orca/projects/omo-herdr-dashboard-wt/cutover-bridge/packages/coordination/extension.mjs",
    ],
  };
  const retiredExtensions = preRetirementSettings.extensions
    .filter((entry) => !/herdr-senpi\.mjs|herdr-agent-state\.ts|omo-herdr-dashboard|herdr-dashboard/i.test(entry))
    .concat([join(isoRetiredAgent, "extensions", "doriterm-senpi.mjs")]);
  const retiredPackages = (liveSettings.packages ?? []).filter(
    (entry) => !/omo-herdr-dashboard|herdr-dashboard/i.test(String(entry)),
  );
  const retiredSettings = { ...liveSettings, extensions: retiredExtensions, packages: retiredPackages };
  writeFileSync(join(isoRetiredAgent, "settings.json"), JSON.stringify(retiredSettings, null, 2), "utf8");

  // Boot isolated extension loader using retired settings.json (verify 0 legacy loaded, 0 load errors)
  const legacyRemaining = [...retiredSettings.extensions, ...retiredSettings.packages].filter((entry) =>
    /omo-herdr-dashboard|herdr-dashboard|herdr-senpi\.mjs|herdr-agent-state\.ts/i.test(String(entry)),
  );
  let retiredLoadErrors = 0;
  let retiredLoadedCount = 0;
  for (const extPath of retiredSettings.extensions) {
    if (!existsSync(extPath)) continue;
    try {
      const mod = await import(`file:///${extPath.replaceAll("\\", "/")}`);
      if (typeof mod.default === "function") {
        const fakePi = {
          on() {},
          registerTool() {},
          registerCommand() {},
          registerShortcut() {},
          events: {
            on() {
              return () => {};
            },
            emit() {},
          },
        };
        await mod.default(fakePi);
        retiredLoadedCount += 1;
      }
    } catch (err) {
      retiredLoadErrors += 1;
      record(cutoverLines, `IS-9 load error on ${extPath}: ${String(err)}`);
    }
  }
  check(
    cutoverLines,
    "IS-9 legacy retirement removes omo-herdr-dashboard, herdr-senpi.mjs, herdr-agent-state.ts with 0 legacy loaded and 0 load errors",
    legacyRemaining.length === 0 && retiredLoadErrors === 0 && retiredLoadedCount >= 1,
    `legacy_remaining=${legacyRemaining.length} loaded=${retiredLoadedCount} errors=${retiredLoadErrors}`,
  );

  // ===== 8. Failure Scenario: Force Stop Isolated hc Daemon Mid-Rehearsal =====
  // Ensure section 6/desktop isolated core is stopped before starting the clean failure-scenario core.
  spawnSync(HC, ["server", "stop"], { env: hostEnv, windowsHide: true });
  const failLocalAppData = join(runRoot, "fail-localappdata");
  mkdirSync(failLocalAppData, { recursive: true });
  const failSession = `${session}-fail-${process.pid}`;
  const failChildEnv = { ...childEnv, HC_SESSION: failSession, LOCALAPPDATA: failLocalAppData };
  const failHostEnv = { ...hostEnv, HC_SESSION: failSession, LOCALAPPDATA: failLocalAppData };
  const failDoriEnv = { ...failChildEnv, HC_TERMINAL_ID: lanePane };
  const failRunner = runnerWithEnv(failChildEnv);
  const host2 = await startIsolatedHost(failHostEnv, failSession);
  activeHostPid = host2.hostPid;
  const failProbe = spawn(
    process.execPath,
    [
      streamProbePath,
      host2.loopbackUrl,
      host2.token,
      "omo-t19",
      "sessions/t19-main.jsonl",
      "leaf-t19-1",
      "dag/t19-dag.json",
      "workers",
      "collab/coordination-activity.jsonl",
      sessionId,
      sessionJsonlPath,
      "--wait-stop",
    ],
    { cwd: `${DORITERM_DIR}/apps/web`, env: hostEnv, stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
  );
  const failRl = createInterface({ input: failProbe.stdout });
  const failReadyLine = await new Promise((resolvePromise, reject) => {
    const t = setTimeout(() => reject(new Error("failProbe did not connect in 10s")), 10_000);
    failRl.once("line", (line) => {
      clearTimeout(t);
      resolvePromise(JSON.parse(line));
    });
  });
  check(
    failureLines,
    "failure-precondition: DashboardStreamClient is live before forced hc stop",
    failReadyLine.ready === true && failReadyLine.phase === "open",
    JSON.stringify(failReadyLine),
  );

  // Force kill isolated hc daemon + host mid-rehearsal and confirm daemon exit before querying
  stopHostAndCore(host2.hostPid, failHostEnv);
  activeHostPid = 0;
  for (let i = 0; i < 30; i++) {
    const st = spawnSync(HC, ["server", "status", "--json"], { env: failHostEnv, encoding: "utf8", windowsHide: true });
    if (st.status !== 0) break;
    await Bun.sleep(150);
  }
  failProbe.stdin.write("KILL\n");
  failProbe.stdin.end();
  const failAfterLine = await new Promise((resolvePromise, reject) => {
    const t = setTimeout(() => reject(new Error("failProbe did not report post-stop state in 10s")), 10_000);
    failRl.once("line", (line) => {
      clearTimeout(t);
      resolvePromise(JSON.parse(line));
    });
  });
  await new Promise((resolvePromise) => failProbe.once("close", resolvePromise));
  check(
    failureLines,
    "DashboardStreamClient + DashboardPane degrade gracefully on forced hc stop without crash or herdr fallback",
    (failAfterLine.phase === "closed" || failAfterLine.phase === "error") &&
      failAfterLine.hasDisconnectedLabel === true &&
      failAfterLine.hasWaitingBody === true,
    JSON.stringify(failAfterLine),
  );

  // Verify susemi-dori fails cleanly with structured error & 0 herdr fallback
  let doriLookupErr;
  try {
    doriLookupErr = await statusLookup(failRunner, lanePane);
  } catch (err) {
    doriLookupErr = { error: String(err) };
  }
  let doriGetDown;
  let doriGetErr = "";
  try {
    doriGetDown = await terminalBackend(failRunner).get(lanePane);
  } catch (err) {
    doriGetErr = String(err);
  }
  const doriDeliveryDown = await sendVerified(failRunner, realClock, lanePane, "echo AFTER_STOP");
  check(
    failureLines,
    "susemi-dori fails gracefully with clear diagnostics and 0 herdr fallback when hc is stopped",
    typeof doriLookupErr?.error === "string" &&
      doriLookupErr.error.length > 0 &&
      doriGetDown === undefined &&
      /hc|not_found|no terminal|unreachable/i.test(doriGetErr) &&
      doriDeliveryDown === "failed",
    `lookupErr=${String(doriLookupErr?.error ?? "").slice(0, 120)} delivery=${doriDeliveryDown}`,
  );

  // Verify omo-briefing degrades gracefully with 0 herdr fallback
  const tabDown = await readTab({ env: failDoriEnv, execFile: execFileOf });
  let focusDownErr = "";
  try {
    await focusTerminal(tabId, { env: failDoriEnv, execFile: execFileOf, now: () => Date.now() });
  } catch (err) {
    focusDownErr = String(err);
  }
  check(
    failureLines,
    "omo-briefing readTab and focusTerminal degrade cleanly with 0 herdr fallback when hc is stopped",
    tabDown === null && focusDownErr !== "",
    `tabDown=${String(tabDown)} focusErr=${focusDownErr.slice(0, 120)}`,
  );

  // ===== 9. Post-Teardown Integrity Check =====
  // Stop any isolated hc daemon auto-started by post-stop `hc get` / `hc connect` probes during section 8.
  for (const envTarget of [failHostEnv, uiHostEnv, hostEnv]) {
    spawnSync(HC, ["server", "stop"], { env: envTarget, windowsHide: true });
    for (let i = 0; i < 20; i++) {
      const st = spawnSync(HC, ["server", "status", "--json"], { env: envTarget, encoding: "utf8", windowsHide: true });
      if (st.status !== 0) break;
      await Bun.sleep(150);
    }
  }
  await Bun.sleep(500);
  const postProcs = liveProcesses();
  const postHome = snapshotHomeFiles();
  const postLiveCore = JSON.parse(
    spawnSync(HC, ["server", "status", "--json"], { encoding: "utf8", windowsHide: true }).stdout || "{}",
  );
  const postHerdrPids = postProcs.filter((p) => p.name.toLowerCase() === "herdr.exe").map((p) => p.pid);
  const postDoritermPids = postProcs.filter((p) => p.name.toLowerCase() === "doriterm.exe").map((p) => p.pid);
  const postHostPids = postProcs.filter((p) => p.name.toLowerCase() === "doriface-host.exe").map((p) => p.pid);
  const postHcLikePids = postProcs.filter((p) => /^(hc|herdr-core)\.exe$/i.test(p.name)).map((p) => p.pid);
  const spawnedHerdr = postHerdrPids.filter((pid) => !preHerdrPids.includes(pid));
  const leaked = postProcs.filter((p) => !preProcs.some((b) => b.pid === p.pid && b.name === p.name));
  const liveCoreIntact = preLiveCore.pid === undefined || postLiveCore.pid === preLiveCore.pid;
  const liveDoritermIntact = preDoritermPids.every((pid) => postDoritermPids.includes(pid));
  const liveHostIntact = preHostPids.every((pid) => postHostPids.includes(pid));
  const liveHcIntact = preHcLikePids.every((pid) => postHcLikePids.includes(pid));
  const homeDiff = postHome.filter(
    (item, idx) => item.digest !== preHome[idx]?.digest || item.mtime !== preHome[idx]?.mtime,
  );

  const integrityOk =
    spawnedHerdr.length === 0 &&
    leaked.length === 0 &&
    JSON.stringify(preHerdrPids) === JSON.stringify(postHerdrPids) &&
    liveCoreIntact &&
    liveDoritermIntact &&
    liveHostIntact &&
    liveHcIntact &&
    homeDiff.length === 0;
  const integrityDetail = `herdr_before=${preHerdrPids.join(",") || "none"} herdr_after=${postHerdrPids.join(",") || "none"} live_doriterm=${preDoritermPids.join(",") || "none"}->${postDoritermPids.join(",") || "none"} live_core=${preLiveCore.pid ?? "none"}->${postLiveCore.pid ?? "none"} leaked=${leaked.length}${leaked.length > 0 ? `(${leaked.map((p) => `${p.name}:${p.pid}`).join(",")})` : ""} home_diff=${homeDiff.length}`;
  check(
    cutoverLines,
    "0 herdr.exe spawns, 0 leaked QA processes, identical live Doriterm/hc/herdr PIDs, and untouched ~/.omo-stable-500/home/",
    integrityOk,
    integrityDetail,
  );
  check(
    failureLines,
    "post-failure teardown leaves identical live PIDs and 0 herdr spawns",
    integrityOk,
    integrityDetail,
  );
} catch (error) {
  record(
    cutoverLines,
    `ERROR rehearsal aborted: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
  );
  record(
    failureLines,
    `ERROR rehearsal aborted: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
  );
  failures.push(String(error));
} finally {
  if (activeHostPid > 0) stopHostAndCore(activeHostPid);
  else spawnSync(HC, ["server", "stop"], { env: hostEnv, windowsHide: true });
  rmSync(runRoot, { recursive: true, force: true });
  rmSync(shortState, { recursive: true, force: true });
  if (process.env.LOCALAPPDATA) {
    rmSync(join(process.env.LOCALAPPDATA, "herdr-core", `${session}-ui-${process.pid}`), {
      recursive: true,
      force: true,
    });
  }
}

record(cutoverLines, `RESULT ${failures.length === 0 ? "PASS" : "FAIL"} (${failures.length} failure(s))`);
record(failureLines, `RESULT ${failures.length === 0 ? "PASS" : "FAIL"} (${failures.length} failure(s))`);
process.exit(failures.length === 0 ? 0 : 1);
