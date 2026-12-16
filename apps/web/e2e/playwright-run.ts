import { fileURLToPath } from "node:url";
import { bindFixtureRoot } from "./fixture-root.ts";

// Playwright normally tears down browsers, web servers and workers. On Windows its runner can itself be aborted,
// so put even those processes (not just the cores) under a fixture-owned kernel lifetime.
await bindFixtureRoot();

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
