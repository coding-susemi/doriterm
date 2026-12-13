import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { HC_VERSION_FLOOR, HC_VERSION_RECOMMENDED } from "../packages/protocol/src/hc-version.ts";
import { hardenStateDirAcl } from "./isolation.ts";

const INSTALLED_HOST = "C:/Users/USER/AppData/Local/Programs/@dorifacedesktop/resources/bin/doriface-host.exe";
const INSTALLED_HC = "C:/Users/USER/AppData/Local/Programs/herdr-core/hc.exe";

const REQUIRED_BASELINE_RPCS = [
  "hello",
  "terminal.list",
  "terminal.get",
  "terminal.read",
  "terminal.send",
  "terminal.keys",
  "terminal.run",
  "terminal.kill",
  "doc.get",
  "events.subscribe",
] as const;

const QA_SCRATCH_BASE = "C:/Users/USER/orca/projects/doriterm-susemi/.qa";

function waitForListeningLine(proc: Bun.Subprocess<"ignore", "pipe", "pipe">, timeoutMs = 15_000): Promise<string> {
  return new Promise((resolveReady, rejectReady) => {
    let collected = "";
    const timer = setTimeout(() => {
      rejectReady(new Error(`doriface-host did not print listening line within ${timeoutMs}ms\n${collected}`));
    }, timeoutMs);

    const decoder = new TextDecoder();

    const pump = async (stream: ReadableStream<Uint8Array>) => {
      const reader = stream.getReader();
      const step = async (): Promise<void> => {
        const { value, done } = await reader.read();
        if (done) return;
        collected += decoder.decode(value, { stream: true });
        const ready = collected.match(/listening on ws:\/\/127\.0\.0\.1:\d+\/v1\/hc \([^\r\n]+\)/);
        if (ready) {
          clearTimeout(timer);
          resolveReady(ready[0]);
          return;
        }
        await step();
      };
      try {
        await step();
      } catch (err) {
        clearTimeout(timer);
        rejectReady(err);
      }
    };

    void pump(proc.stdout);
    void pump(proc.stderr);
    void proc.exited.then((code) => {
      clearTimeout(timer);
      rejectReady(new Error(`doriface-host exited early (${code}): ${collected}`));
      return undefined;
    });
  });
}

async function hcDiscover(
  hcBin: string,
  session: string,
  env: Record<string, string | undefined>,
): Promise<{ readonly version: string; readonly methods: readonly string[] }> {
  const child = Bun.spawn([hcBin, "connect", "--session", session], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env,
  });
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "rpc.discover", params: {} })}\n`);
  await child.stdin.end();
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exitCode !== 0 && stdout.trim() === "") {
    throw new Error(`hc connect rpc.discover failed (${exitCode}): ${stderr}`);
  }
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parsed = JSON.parse(trimmed) as {
      id?: unknown;
      result?: { info?: { version?: string }; methods?: readonly { name?: string }[] };
      error?: unknown;
    };
    if (parsed.id === 1) {
      if (parsed.error !== undefined) {
        throw new Error(`hc rpc.discover error: ${JSON.stringify(parsed.error)}`);
      }
      const version = parsed.result?.info?.version ?? "unknown";
      const methods = (parsed.result?.methods ?? [])
        .map((m) => m.name)
        .filter((name): name is string => typeof name === "string");
      return { version, methods };
    }
  }
  throw new Error(`hc connect rpc.discover returned no id=1 reply: stdout=${stdout} stderr=${stderr}`);
}

describe("v0.1.60 + hc 0.1.22 baseline (IS-1 / GAP-1)", () => {
  const createdDirs: string[] = [];

  afterAll(() => {
    for (const dir of createdDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("isolated doriface-host 0.1.60 + hc 0.1.22 exposes all 10 required baseline RPCs", async () => {
    expect(existsSync(INSTALLED_HOST)).toBe(true);
    expect(existsSync(INSTALLED_HC)).toBe(true);
    expect(HC_VERSION_FLOOR).toBe("0.1.17");
    expect(HC_VERSION_RECOMMENDED).toBe("0.1.22");

    mkdirSync(QA_SCRATCH_BASE, { recursive: true });
    const runRoot = mkdtempSync(join(QA_SCRATCH_BASE, "t1-hc-cov-"));
    createdDirs.push(runRoot);
    const stateDir = resolve(runRoot, "host-state");
    hardenStateDirAcl(stateDir);

    const session = `doriterm-qa-t1-${process.pid}`;
    const childEnv: Record<string, string | undefined> = {
      ...process.env,
      HC_SESSION: session,
      DORITERM_PROFILE: session,
      DORIFACE_HOST_STATE_DIR: stateDir,
    };

    const host = Bun.spawn(
      [
        INSTALLED_HOST,
        "--local-only",
        "--no-resume",
        "--listen",
        "127.0.0.1:0",
        "--state-dir",
        stateDir,
        "--session",
        session,
        "--print-token",
      ],
      { stdin: "ignore", stdout: "pipe", stderr: "pipe", env: childEnv },
    );

    try {
      const readyLine = await waitForListeningLine(host, 15_000);
      expect(readyLine).toContain("hc 0.1.22");
      expect(readyLine).toContain(`session ${session}`);

      const discovered = await hcDiscover(INSTALLED_HC, session, childEnv);
      expect(discovered.version).toBe("0.1.22");
      for (const method of REQUIRED_BASELINE_RPCS) {
        expect(discovered.methods).toContain(method);
      }

      const ls = spawnSync(INSTALLED_HC, ["ls", "--json"], { env: childEnv, encoding: "utf8", windowsHide: true });
      expect(ls.status).toBe(0);
      expect(JSON.parse(ls.stdout)).toEqual({ hidden_finished: 0, terminals: [] });
    } finally {
      if (process.platform === "win32") {
        spawnSync("taskkill", ["/PID", String(host.pid), "/T", "/F"], { encoding: "utf8", windowsHide: true });
      } else {
        host.kill("SIGTERM");
      }
      await host.exited.catch(() => undefined);
      spawnSync(INSTALLED_HC, ["server", "stop"], { env: childEnv, encoding: "utf8", windowsHide: true });
    }
  }, 25_000);

  test("#3773 doriface-host mcp join CLI help and refusal on un-paired host", () => {
    const help = spawnSync(INSTALLED_HOST, ["mcp", "--help"], { encoding: "utf8", windowsHide: true });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("doriface-host mcp join <paired-hostId> [--state-dir <dir>]");

    mkdirSync(QA_SCRATCH_BASE, { recursive: true });
    const runRoot = mkdtempSync(join(QA_SCRATCH_BASE, "t1-mcp-join-"));
    createdDirs.push(runRoot);
    const stateDir = resolve(runRoot, "state");
    hardenStateDirAcl(stateDir);

    const refusal = spawnSync(
      INSTALLED_HOST,
      ["mcp", "join", "nonexistent-paired-host", "--state-dir", stateDir],
      { encoding: "utf8", windowsHide: true },
    );
    expect(refusal.status).not.toBe(0);
  });

  test("unhardened state-dir with non-owner ACE fails fast with exit code 3 startup-failed", () => {
    if (process.platform !== "win32") return;
    mkdirSync(QA_SCRATCH_BASE, { recursive: true });
    const unsafeDir = mkdtempSync(join(QA_SCRATCH_BASE, "t1-unsafe-acl-"));
    createdDirs.push(unsafeDir);
    const grant = spawnSync("icacls", [unsafeDir, "/grant", "*S-1-1-0:(RX)"], {
      encoding: "utf8",
      windowsHide: true,
    });
    expect(grant.status).toBe(0);
    const res = spawnSync(
      INSTALLED_HOST,
      ["--local-only", "--no-resume", "--listen", "127.0.0.1:0", "--state-dir", unsafeDir],
      { encoding: "utf8", windowsHide: true, timeout: 10_000 },
    );
    expect(res.status).toBe(3);
    expect(`${res.stdout}\n${res.stderr}`).toContain("startup-failed");
  }, 15_000);
});
