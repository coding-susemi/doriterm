// Subprocess entry point for windows-fixture-job.test.ts. Never starts an HC core or a user terminal.
import { fileURLToPath } from "node:url";
import { ownWindowsFixtureTree, windowsParentWatch } from "./windows-fixture-job.ts";

const [role] = process.argv.slice(2);

if (role === "root") {
  ownWindowsFixtureTree();
  const parent = windowsParentWatch(process.ppid);
  setInterval(() => {
    if (!parent.alive()) process.exit(1);
  }, 25);
  const launcher = Bun.spawn(
    ["node", fileURLToPath(new URL("./windows-fixture-job-orphan.cjs", import.meta.url)), "launcher"],
    { stdout: "inherit", stderr: "inherit" },
  );
  if ((await launcher.exited) !== 0) throw new Error("fixture probe's Node launcher failed");
  console.log(`root ${process.pid} launcher ${launcher.pid}`);
} else if (role === "worker") {
  await Bun.spawn([process.execPath, import.meta.path, "root"], {
    stdout: "inherit",
    stderr: "inherit",
  }).exited;
}
