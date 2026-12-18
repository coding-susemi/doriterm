import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createDoritermSenpiExtension, encodeOsc7501 } from "../.qa/staging/doriterm-senpi.mjs";
import { agentTree } from "../skills/doriterm-ultimate/scripts/src/agents.ts";
import { waitingApi } from "../skills/doriterm-ultimate/scripts/src/agents-waiting.ts";

const LIVE_OMO_AGENT = "C:/Users/USER/.omo-stable-500/home/.omo/agent";
const DORI_MAIN_SESSION =
  "C:/Users/USER/orca/projects/susemi-dori-wt/susemi-discord-voice-w1/voice/src/host/dori-main-session.mjs";
const GLOBAL_MODULES = "C:/Users/USER/.bun/install/global/node_modules";
const BRIDGE_BIN =
  "C:/Users/USER/orca/projects/omo-herdr-dashboard-wt/cutover-bridge/bin/doriterm-dashboard-bridge.mjs";
const LEGACY_HERDR_AGENT_STATE = `${LIVE_OMO_AGENT}/extensions/herdr-agent-state.ts`;
const LEGACY_DASH_TODO_EXT =
  "C:/Users/USER/orca/projects/omo-herdr-dashboard-wt/cutover-bridge/packages/todo/extension.mjs";
const LEGACY_DASH_DAG_EXT =
  "C:/Users/USER/orca/projects/omo-herdr-dashboard-wt/cutover-bridge/packages/dag/extension.mjs";
const QA_SCRATCH_BASE = "C:/Users/USER/orca/projects/doriterm-susemi/.qa";

function stripHerdrEnv(base: NodeJS.ProcessEnv = process.env): Record<string, string | undefined> {
  const next: Record<string, string | undefined> = { ...base };
  delete next["HERDR_ENV"];
  delete next["HERDR_PANE_ID"];
  delete next["HERDR_SOCKET_PATH"];
  delete next["HERDR_TAB_ID"];
  delete next["HERDR_BIN_PATH"];
  return next;
}

describe("Phase 1 zero-herdr active modes, hc agent tracking, and cutover bridge (Todo 4)", () => {
  const dirs: string[] = [];

  afterAll(() => {
    for (const d of dirs) {
      try {
        rmSync(d, { recursive: true, force: true });
      } catch {
        continue;
      }
    }
  });

  test("all 7 zero-herdr active modes initialize cleanly in an isolated OMO_AGENT_DIR copy with HERDR_* stripped", async () => {
    mkdirSync(QA_SCRATCH_BASE, { recursive: true });
    const isoRoot = mkdtempSync(join(QA_SCRATCH_BASE, "t4-modes-"));
    dirs.push(isoRoot);
    const isoAgent = join(isoRoot, ".omo", "agent");
    mkdirSync(join(isoAgent, "extensions"), { recursive: true });
    mkdirSync(join(isoAgent, "packages"), { recursive: true });

    cpSync(join(LIVE_OMO_AGENT, "extensions", "early-compaction.js"), join(isoAgent, "extensions", "early-compaction.js"));
    cpSync(join(LIVE_OMO_AGENT, "oracle-advisor"), join(isoAgent, "oracle-advisor"), { recursive: true });
    cpSync(join(LIVE_OMO_AGENT, "extensions", "omo-oracle-advisor.js"), join(isoAgent, "extensions", "omo-oracle-advisor.js"));
    cpSync(join(LIVE_OMO_AGENT, "memento"), join(isoAgent, "memento"), { recursive: true });
    cpSync(join(LIVE_OMO_AGENT, "extensions", "omo-memento.js"), join(isoAgent, "extensions", "omo-memento.js"));
    cpSync(join(LIVE_OMO_AGENT, "primary-agents"), join(isoAgent, "primary-agents"), { recursive: true });
    cpSync(join(LIVE_OMO_AGENT, "extensions", "omo-primary-agents.js"), join(isoAgent, "extensions", "omo-primary-agents.js"));
    cpSync(join(LIVE_OMO_AGENT, "task-no-fallback-pkg"), join(isoAgent, "task-no-fallback-pkg"), { recursive: true });
    cpSync(
      join(LIVE_OMO_AGENT, "packages", "piomo-agent-coordination-mod"),
      join(isoAgent, "packages", "piomo-agent-coordination-mod"),
      { recursive: true },
    );

    const nmDir = join(isoRoot, "node_modules");
    mkdirSync(nmDir, { recursive: true });
    const senpiTarget = join(GLOBAL_MODULES, "@code-yeongyu");
    if (existsSync(senpiTarget)) {
      symlinkSync(senpiTarget, join(nmDir, "@code-yeongyu"), process.platform === "win32" ? "junction" : "dir");
    }
    const earendilDir = join(nmDir, "@earendil-works");
    mkdirSync(earendilDir, { recursive: true });
    const piAiTarget = join(GLOBAL_MODULES, "@earendil-works", "pi-ai");
    if (existsSync(piAiTarget)) {
      symlinkSync(piAiTarget, join(earendilDir, "pi-ai"), process.platform === "win32" ? "junction" : "dir");
    }
    const piCodingAgentDir = join(earendilDir, "pi-coding-agent");
    mkdirSync(piCodingAgentDir, { recursive: true });
    writeFileSync(
      join(piCodingAgentDir, "package.json"),
      JSON.stringify({ name: "@earendil-works/pi-coding-agent", type: "module", main: "./index.mjs" }),
    );
    writeFileSync(join(piCodingAgentDir, "index.mjs"), `export * from "@code-yeongyu/senpi";\n`);

    const runnerScript = join(isoRoot, "load-7-modes.mjs");
    writeFileSync(
      runnerScript,
      `
import { pathToFileURL } from 'node:url';

function createMockPi(name) {
  const handlers = new Map();
  const tools = new Map();
  const commands = new Map();
  const eventHandlers = new Map();
  return {
    name,
    sessionKind: 'interactive',
    on(ev, fn) { handlers.set(ev, [...(handlers.get(ev) ?? []), fn]); },
    registerTool(def) { if (def?.name) tools.set(def.name, def); },
    registerCommand(cmd, def) { commands.set(cmd, def); },
    registerShortcut() {},
    registerMessageRenderer() {},
    registerProvider() {},
    getActiveTools() { return [...tools.keys()]; },
    setActiveTools() {},
    getAllTools() { return [...tools.values()]; },
    getThinkingLevel() { return 'medium'; },
    setThinkingLevel() {},
    getSessionName() { return 'qa-session'; },
    setSessionName() {},
    setModel() {},
    sendMessage() {},
    sendUserMessage() {},
    appendEntry() {},
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    events: {
      on(ch, fn) { eventHandlers.set(ch, [...(eventHandlers.get(ch) ?? []), fn]); return () => {}; },
      emit() {},
    },
    _handlers: handlers,
    _tools: tools,
    _commands: commands,
  };
}

const targets = [
  ['early-compaction.js', ${JSON.stringify(join(isoAgent, "extensions", "early-compaction.js"))}],
  ['omo-oracle-advisor.js', ${JSON.stringify(join(isoAgent, "extensions", "omo-oracle-advisor.js"))}],
  ['omo-memento.js', ${JSON.stringify(join(isoAgent, "extensions", "omo-memento.js"))}],
  ['omo-primary-agents.js', ${JSON.stringify(join(isoAgent, "extensions", "omo-primary-agents.js"))}],
  ['task-no-fallback-pkg', ${JSON.stringify(join(isoAgent, "task-no-fallback-pkg", "omo-task-no-fallback.js"))}],
  ['piomo-agent-coordination-mod', ${JSON.stringify(join(isoAgent, "packages", "piomo-agent-coordination-mod", "dist", "extension.js"))}],
  ['dori-main-session.mjs', ${JSON.stringify(DORI_MAIN_SESSION)}],
];

const results = [];
for (const [label, filePath] of targets) {
  const mod = await import(pathToFileURL(filePath).href);
  const fn = mod.default;
  if (typeof fn !== 'function') throw new Error(label + ' default export is not a function');
  const pi = createMockPi(label);
  await fn(pi);
  results.push({ label, handlers: pi._handlers.size, tools: pi._tools.size, commands: pi._commands.size });
}
console.log(JSON.stringify({ ok: true, herdrEnv: process.env.HERDR_ENV ?? null, results }));
`,
      "utf8",
    );

    const cleanEnv = {
      ...stripHerdrEnv(),
      HOME: isoRoot,
      USERPROFILE: isoRoot,
      OMO_AGENT_DIR: isoAgent,
      PI_CODING_AGENT_DIR: isoAgent,
      HC_SESSION: "doriterm-susemi-qa",
      HC_TERMINAL_ID: "term-qa-modes",
    };

    const run = spawnSync(process.execPath, [runnerScript], {
      cwd: isoRoot,
      env: cleanEnv,
      encoding: "utf8",
      windowsHide: true,
    });
    if (run.status !== 0) {
      throw new Error(`7-mode loader failed (${run.status}):\nstdout=${run.stdout}\nstderr=${run.stderr}`);
    }
    const parsed = JSON.parse(run.stdout.trim()) as {
      ok: boolean;
      herdrEnv: string | null;
      results: readonly { label: string }[];
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.herdrEnv).toBeNull();
    expect(parsed.results).toHaveLength(7);
  });

  test("doriterm-senpi + agents.ts + waitingApi parity tracks working/blocked/idle without HERDR_SOCKET_PATH", async () => {
    const emitted: string[] = [];
    const labelsCalled: { terminalId: string; labels: readonly string[] }[] = [];
    const handlers = new Map<string, ((ev: unknown, ctx: unknown) => unknown)[]>();
    const eventBus = new Map<string, ((data: unknown) => void)[]>();

    const pi = {
      on(name: string, fn: (ev: unknown, ctx: unknown) => unknown) {
        handlers.set(name, [...(handlers.get(name) ?? []), fn]);
      },
      events: {
        on(ch: string, fn: (data: unknown) => void) {
          eventBus.set(ch, [...(eventBus.get(ch) ?? []), fn]);
        },
      },
    };

    const ext = createDoritermSenpiExtension({
      env: { HC_TERMINAL_ID: "t_99" },
      writeStatus: (seq: string) => emitted.push(seq),
      labelTerminal: async (opts: { terminalId: string; labels: readonly string[] }) => {
        labelsCalled.push({ terminalId: opts.terminalId, labels: opts.labels });
        return { ok: true, skipped: false };
      },
    });
    ext(pi);

    const ctx = {
      mode: "tui",
      isIdle: () => true,
      sessionManager: { getSessionId: () => "sess-qa-1" },
    };

    await Promise.all((handlers.get("session_start") ?? []).map((fn) => fn({}, ctx)));
    for (const fn of handlers.get("agent_start") ?? []) fn({}, ctx);
    for (const fn of eventBus.get("doriterm:blocked") ?? []) fn({ active: true, kind: "question", label: "Continue?" });
    for (const fn of eventBus.get("doriterm:blocked") ?? []) fn({ active: false });
    for (const fn of handlers.get("agent_settled") ?? []) fn({}, ctx);
    for (const fn of handlers.get("session_shutdown") ?? []) fn({}, ctx);

    expect(labelsCalled).toEqual([{ terminalId: "t_99", labels: ["agent=senpi", "omo_session=sess-qa-1"] }]);
    expect(emitted).toEqual([
      encodeOsc7501("idle", { app: "senpi" }),
      encodeOsc7501("working", { app: "senpi" }),
      encodeOsc7501("blocked", { app: "senpi", kind: "question", message: "Continue?" }),
      encodeOsc7501("working", { app: "senpi" }),
      encodeOsc7501("idle", { app: "senpi" }),
      encodeOsc7501("clear"),
    ]);

    const tree = agentTree({
      terminals: [
        {
          address: "t_99",
          state: "live",
          status: { state: "blocked", app: "omo", kind: "question", msg: "Continue?" },
          argv: ["omo"],
          opener: "agent",
        },
      ],
    });
    expect(tree).toHaveLength(1);
    expect(tree[0]?.status).toBe("blocked");
    expect(tree[0]?.why).toBe("question");
    expect(tree[0]?.message).toBe("Continue?");

    const waiting = waitingApi(
      async (method) => {
        if (method === "terminal.list") {
          return {
            terminals: [
              {
                address: "t_99",
                state: "live",
                status: { state: "blocked", app: "omo", kind: "question", msg: "Continue?" },
                argv: ["omo"],
                opener: "agent",
              },
            ],
          };
        }
        if (method === "machine.exec") {
          return { exit_code: 1, stdout: "", stderr: "" };
        }
        return {};
      },
      undefined,
    );
    const waitingList = await waiting.waiting();
    expect(waitingList.rows.some((row) => row.terminal === "t_99" && row.why === "question")).toBe(true);
  });

  test("doriterm-senpi agent_start clears stale blockedCount and force-emits working; agent_settled force-emits idle when unblocked", async () => {
    const emitted: string[] = [];
    const handlers = new Map<string, ((ev: unknown, ctx: unknown) => unknown)[]>();
    const eventBus = new Map<string, ((data: unknown) => void)[]>();

    const pi = {
      on(name: string, fn: (ev: unknown, ctx: unknown) => unknown) {
        handlers.set(name, [...(handlers.get(name) ?? []), fn]);
      },
      events: {
        on(ch: string, fn: (data: unknown) => void) {
          eventBus.set(ch, [...(eventBus.get(ch) ?? []), fn]);
        },
      },
    };

    const ext = createDoritermSenpiExtension({
      env: { HC_TERMINAL_ID: "t_stale" },
      writeStatus: (seq: string) => emitted.push(seq),
      labelTerminal: async () => ({ ok: true, skipped: false }),
    });
    ext(pi);

    const ctx = {
      mode: "tui",
      isIdle: () => true,
      sessionManager: { getSessionId: () => "sess-stale-1" },
    };

    const fire = (name: string) => {
      for (const fn of handlers.get(name) ?? []) fn({}, ctx);
    };
    const emitBlocked = (data: unknown) => {
      for (const fn of eventBus.get("doriterm:blocked") ?? []) fn(data);
    };

    await Promise.all((handlers.get("session_start") ?? []).map((fn) => fn({}, ctx)));
    // Stale blockedCount left > 0 without matching active:false must be cleared by agent_start
    emitBlocked({ active: true, kind: "question", label: "Crash prompt?" });
    fire("agent_start");
    // Repeated agent_start must still force-emit working to overwrite external app=omo blocked in hc
    fire("agent_start");
    // agent_settled when blockedCount === 0 must force-emit idle even if repeated
    fire("agent_settled");
    fire("agent_settled");
    // Active blockedCount > 0 must stay blocked through agent_settled until cleared or next agent_start
    emitBlocked({ active: true, kind: "permission", label: "Approve?" });
    fire("agent_settled");
    fire("agent_start");

    expect(emitted).toEqual([
      encodeOsc7501("idle", { app: "senpi" }),
      encodeOsc7501("blocked", { app: "senpi", kind: "question", message: "Crash prompt?" }),
      encodeOsc7501("working", { app: "senpi" }),
      encodeOsc7501("working", { app: "senpi" }),
      encodeOsc7501("idle", { app: "senpi" }),
      encodeOsc7501("idle", { app: "senpi" }),
      encodeOsc7501("blocked", { app: "senpi", kind: "permission", message: "Approve?" }),
      encodeOsc7501("working", { app: "senpi" }),
    ]);
  });

  test("Phase 1 cutover dashboard bridge renders Todo/DAG/Collab summary with HERDR_* stripped", () => {
    mkdirSync(QA_SCRATCH_BASE, { recursive: true });
    const dir = mkdtempSync(join(QA_SCRATCH_BASE, "t4-bridge-"));
    dirs.push(dir);
    const sessionFile = join(dir, "session.jsonl");
    writeFileSync(
      sessionFile,
      JSON.stringify({
        id: "leaf1",
        parentId: null,
        type: "custom",
        customType: "senpi.todo-state",
        data: { schema: "v2", phases: [{ name: "Phase 1", tasks: [{ content: "Cutover bridge", status: "completed" }] }] },
      }) + "\n",
    );
    const tasksDir = join(dir, "tasks");
    mkdirSync(tasksDir, { recursive: true });
    writeFileSync(
      join(tasksDir, "st_bridge.json"),
      JSON.stringify({ task_id: "st_bridge", session_id: "s-bridge", description: "Bridge check", status: "completed" }),
    );
    const activityFile = join(dir, "coordination-activity.jsonl");
    writeFileSync(
      activityFile,
      JSON.stringify({
        v: 1,
        kind: "notify",
        ts: "2026-12-14T00:00:00Z",
        from: "lead",
        to: "qa",
        summary: "Bridge ready",
        ok: true,
        session: "s-bridge",
      }) + "\n",
    );

    const res = spawnSync(
      "node",
      [BRIDGE_BIN, "--session-file", sessionFile, "--leaf-id", "leaf1", "--tasks-dir", tasksDir, "--activity-file", activityFile, "--session", "s-bridge", "--json"],
      { env: stripHerdrEnv(), encoding: "utf8", windowsHide: true },
    );
    expect(res.status).toBe(0);
    const summary = JSON.parse(res.stdout);
    expect(summary.herdrRequired).toBe(false);
    expect(summary.todo.counts.completed).toBe(1);
    expect(summary.workers.completed).toBe(1);
    expect(summary.collab.count).toBe(1);
  });

  test("legacy herdr-agent-state.ts and omo-herdr-dashboard no-op cleanly when HERDR_* are stripped", () => {
    mkdirSync(QA_SCRATCH_BASE, { recursive: true });
    const dir = mkdtempSync(join(QA_SCRATCH_BASE, "t4-legacy-noop-"));
    dirs.push(dir);
    const checkScript = join(dir, "legacy-noop.ts");
    writeFileSync(
      checkScript,
      `
import herdrAgentState from ${JSON.stringify(LEGACY_HERDR_AGENT_STATE)};
import todoExt from ${JSON.stringify(LEGACY_DASH_TODO_EXT)};
import dagExt from ${JSON.stringify(LEGACY_DASH_DAG_EXT)};

const registered = [];
const pi = {
  on(name) { registered.push(name); },
  registerCommand(name) { registered.push('cmd:' + name); },
  registerTool(def) { registered.push('tool:' + def?.name); },
  registerShortcut() {},
  events: { on() {}, emit() {} },
};

herdrAgentState(pi);
const agentStateEvents = [...registered];
registered.length = 0;

todoExt(pi);
dagExt(pi);
// Legacy extensions either exit immediately (herdrAgentState registers 0 hooks) or stay inert without HERDR_ENV=1
console.log(JSON.stringify({ ok: true, agentStateEvents, dashRegistered: registered }));
`,
      "utf8",
    );

    const run = spawnSync(process.execPath, [checkScript], {
      cwd: dir,
      env: stripHerdrEnv(),
      encoding: "utf8",
      windowsHide: true,
    });
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout.trim()) as { ok: boolean; agentStateEvents: string[] };
    expect(parsed.ok).toBe(true);
    expect(parsed.agentStateEvents).toEqual([]);
  });
});
