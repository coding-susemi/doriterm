// Playwright workers import machine.ts under Node. Only the Bun process actually starting a fixture owns its tree.
import type * as Windows from "./windows-fixture-job.ts";

let owner: typeof Windows | undefined;

export async function bindFixtureRoot(): Promise<void> {
  if (process.platform !== "win32") return;
  const windows = await import("./windows-fixture-job.ts");
  if (owner) return;
  windows.ownWindowsFixtureTree();
  owner = windows;
  const parent = windows.windowsParentWatch(process.ppid);
  const check = (): void => {
    if (!parent.alive()) process.exit(1);
  };
  check();
  setInterval(check, 250).unref();
  process.once("exit", parent.close);
}

/** Bind immediately after spawn, before yielding to stream readers or the exit event. */
export async function fixtureExit(child: Pick<Bun.Subprocess, "pid" | "exited">): Promise<number> {
  const watch = owner?.windowsProcessWatch(child.pid);
  try {
    const code = await child.exited;
    if (watch && !watch.exitedWithin(3000)) throw new Error(`fixture ${watch.pid}@${watch.createdAt} still running`);
    return code;
  } finally {
    watch?.close();
  }
}
