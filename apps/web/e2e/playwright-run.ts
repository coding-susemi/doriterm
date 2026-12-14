import { fileURLToPath } from "node:url";

// Playwright normally tears down browsers, web servers and workers. On Windows its runner can itself be aborted,
// so put even those processes (not just the cores) under a fixture-owned kernel lifetime.
if (process.platform === "win32") {
  const { ownWindowsFixtureTree, windowsParentWatch } = await import("./windows-fixture-job.ts");
  ownWindowsFixtureTree();
  const parent = windowsParentWatch(process.ppid);
  if (!parent.alive()) process.exit(1);
  const timer = setInterval(() => {
    if (!parent.alive()) process.exit(1);
  }, 250);
  timer.unref();
  process.once("exit", parent.close);
}

const cli = fileURLToPath(import.meta.resolve("@playwright/test/cli"));
const runner = Bun.spawn(["node", cli, "test", ...process.argv.slice(2)], {
  stdin: "inherit",
  stdout: "inherit",
  stderr: "inherit",
});
if (process.platform !== "win32") {
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => runner.kill("SIGINT"));
}
process.exit(await runner.exited);
