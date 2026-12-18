// Doriterm-native replacement for herdr-senpi.mjs & herdr-agent-state.ts.
// Emits OSC 7501 terminal status sequences and updates hc terminal labels via argv arrays
// without connecting to HERDR_SOCKET_PATH or spawning herdr.exe.

import { spawn } from "node:child_process";
import { dirname } from "node:path";

export const OSC_7501_PREFIX = "\x1b]7501;";
export const OSC_7501_SUFFIX = "\x1b\\";

function sanitizeToken(value, fallback = "") {
  if (typeof value !== "string") return fallback;
  let out = "";
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (code < 0x20 || code === 0x7f || ch === ":" || ch === ";" || ch === "\\") out += " ";
    else out += ch;
  }
  return out.trim();
}

/**
 * @param {string} state
 * @param {{ app?: string; kind?: string; message?: string }} [options]
 * @returns {string}
 */
export function encodeOsc7501(state, { app = "senpi", kind, message } = {}) {
  if (app === "senpi") {
    if (state === "working") return `${OSC_7501_PREFIX}state=working:app=senpi${OSC_7501_SUFFIX}`;
    if (state === "idle") return `${OSC_7501_PREFIX}state=idle:app=senpi${OSC_7501_SUFFIX}`;
  }
  if (state === "clear") {
    return `${OSC_7501_PREFIX}state=clear${OSC_7501_SUFFIX}`;
  }
  const pairs = [`state=${sanitizeToken(state, "idle")}`];
  if (app) pairs.push(`app=${sanitizeToken(app, "senpi")}`);
  if (state === "blocked" && kind) {
    pairs.push(`kind=${sanitizeToken(kind)}`);
  }
  if (state === "blocked" && message) {
    const trimmed = String(message).slice(0, 240);
    pairs.push(`msg=${Buffer.from(trimmed, "utf8").toString("base64")}`);
  }
  return `${OSC_7501_PREFIX}${pairs.join(":")}${OSC_7501_SUFFIX}`;
}

export function runHcLabel({
  hcBin = process.env.HC_BIN_PATH || "hc",
  terminalId = process.env.HC_TERMINAL_ID || "",
  labels = [],
  spawnFn = spawn,
} = {}) {
  if (!terminalId || !/^[A-Za-z0-9_.:-]+$/.test(terminalId) || labels.length === 0) {
    return Promise.resolve({ ok: false, skipped: true });
  }
  return new Promise((resolve) => {
    try {
      const child = spawnFn(hcBin, ["label", terminalId, ...labels], {
        stdio: "ignore",
        windowsHide: true,
      });
      child.on("error", () => resolve({ ok: false, skipped: false }));
      child.on("exit", (code) => resolve({ ok: code === 0, code }));
    } catch {
      resolve({ ok: false, skipped: false });
    }
  });
}

function resolveAgentDir(env, ctx) {
  const fromEnv = env.PI_CODING_AGENT_DIR || env.OMO_CODING_AGENT_DIR || env.SENPI_CODING_AGENT_DIR || "";
  if (fromEnv.trim() !== "") return fromEnv.trim();
  const sessionFile = ctx?.sessionManager?.getSessionFile?.() || env.PI_SESSION_FILE || "";
  if (typeof sessionFile === "string" && sessionFile.trim() !== "") {
    return dirname(dirname(dirname(sessionFile.trim())));
  }
  return "";
}

function registerDashboardSource(env, agentDir) {
  const hostUrl = env.DORIFACE_HOST_URL;
  const token = env.DORIFACE_HOST_TOKEN;
  if (!hostUrl || !token || !agentDir) return;
  try {
    const base = hostUrl
      .replace(/^ws:/i, "http:")
      .replace(/^wss:/i, "https:")
      .replace(/\/v1\/hc\/?$/i, "")
      .replace(/\/$/, "");
    void fetch(`${base}/v1/dashboard/sources`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ id: "omo", rootDir: agentDir, label: "OmO" }),
      signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(2000) : undefined,
    }).catch(() => {});
  } catch {}
}

/**
 * @param {{
 *   env?: Record<string, string | undefined>;
 *   writeStatus?: (seq: string) => void;
 *   labelTerminal?: (opts: { hcBin?: string; terminalId: string; labels: readonly string[] }) => Promise<{ ok: boolean; skipped: boolean }>;
 *   hcBin?: string;
 * }} [options]
 */
export function createDoritermSenpiExtension({
  env = process.env,
  writeStatus = (seq) => process.stdout.write(seq),
  labelTerminal = runHcLabel,
  hcBin = env.HC_BIN_PATH || "hc",
} = {}) {
  const terminalId = typeof env.HC_TERMINAL_ID === "string" ? env.HC_TERMINAL_ID : "";

  return function doritermSenpi(pi) {
    let agentActive = false;
    let blockedCount = 0;
    let blockedKind;
    let blockedMessage;
    let lastEncoded;
    let rootSession = false;

    const publish = (force = false) => {
      const seq =
        blockedCount > 0
          ? encodeOsc7501("blocked", { kind: blockedKind, message: blockedMessage })
          : encodeOsc7501(agentActive ? "working" : "idle");
      if (!force && seq === lastEncoded) return;
      lastEncoded = seq;
      writeStatus(seq);
    };

    const updateBlocked = (data) => {
      if (!rootSession) return;
      if (!data?.active) {
        blockedCount = Math.max(0, blockedCount - 1);
        if (blockedCount === 0) {
          blockedKind = undefined;
          blockedMessage = undefined;
        }
        publish();
        return;
      }
      blockedCount += 1;
      blockedKind = typeof data.kind === "string" ? data.kind : "question";
      blockedMessage = typeof data.label === "string" ? data.label : undefined;
      publish();
    };

    pi.events?.on?.("doriterm:blocked", updateBlocked);
    pi.events?.on?.("herdr:blocked", updateBlocked);

    pi.on("session_start", async (_event, ctx) => {
      if (ctx?.mode !== "tui") return;
      rootSession = true;
      const idle = typeof ctx?.isIdle === "function" ? ctx.isIdle() : true;
      agentActive = idle === false;
      publish(true);
      const sessionId = ctx?.sessionManager?.getSessionId?.();
      const agentDir = resolveAgentDir(env, ctx);
      registerDashboardSource(env, agentDir);
      if (terminalId && sessionId) {
        const labels = ["agent=senpi", `omo_session=${sanitizeToken(sessionId)}`];
        if (agentDir) {
          labels.push(`omo_root_b64=${Buffer.from(agentDir, "utf8").toString("base64url")}`);
        }
        await labelTerminal({
          hcBin,
          terminalId,
          labels,
        });
      }
    });

    pi.on("agent_start", () => {
      if (!rootSession) return;
      blockedCount = 0;
      blockedKind = undefined;
      blockedMessage = undefined;
      agentActive = true;
      publish(true);
    });

    pi.on("agent_settled", (_event, ctx) => {
      if (!rootSession) return;
      if (typeof ctx?.isIdle === "function" && ctx.isIdle() !== true) return;
      agentActive = false;
      publish(blockedCount === 0);
    });

    pi.on("session_shutdown", () => {
      rootSession = false;
      blockedCount = 0;
      agentActive = false;
      lastEncoded = undefined;
      writeStatus(encodeOsc7501("clear"));
    });
  };
}

export default createDoritermSenpiExtension();
