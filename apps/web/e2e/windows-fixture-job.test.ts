import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { windowsProcessWatch } from "./windows-fixture-job.ts";

const probe = fileURLToPath(new URL("./windows-fixture-job-probe.ts", import.meta.url));

async function observed(stream: ReadableStream<Uint8Array>): Promise<{ root: number; launcher: number; child: number }> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  const next = async (): ReturnType<typeof observed> => {
    const chunk = await reader.read();
    if (chunk.done) throw new Error(`fixture exited before reporting process IDs: ${text}`);
    text += decoder.decode(chunk.value, { stream: true });
    const root = /^root (\d+) launcher (\d+)\r?$/m.exec(text);
    const child = /^descendant (\d+)\r?$/m.exec(text);
    return root && child ? { root: Number(root[1]), launcher: Number(root[2]), child: Number(child[1]) } : next();
  };
  try {
    return await next();
  } finally {
    reader.releaseLock();
  }
}

for (const stop of ["timeout", "worker abort"] as const) {
  test.skipIf(process.platform !== "win32")(`Windows fixture job ends an orphaned grandchild after ${stop}`, async () => {
    const root = Bun.spawn([process.execPath, probe, stop === "timeout" ? "root" : "worker"], {
      stdout: "pipe",
      stderr: "inherit",
    });
    try {
      const pids = await observed(root.stdout);
      const fixture = windowsProcessWatch(pids.root);
      const launcher = windowsProcessWatch(pids.launcher);
      const child = windowsProcessWatch(pids.child);
      try {
        expect(fixture.exitedWithin(0)).toBe(false);
        expect(launcher.exitedWithin(0)).toBe(true);
        expect(child.exitedWithin(0)).toBe(false);
        root.kill("SIGKILL");
        await root.exited;
        expect(fixture.exitedWithin(3000)).toBe(true);
        expect(child.exitedWithin(3000)).toBe(true);
        console.log(`${stop}: fixture ${pids.root} and grandchild ${pids.child} exited`);
      } finally {
        fixture.close();
        launcher.close();
        child.close();
      }
    } finally {
      root.kill("SIGKILL");
      await root.exited;
    }
  }, 8000);
}
