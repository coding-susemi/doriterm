// Node's process exits without cleaning up the unref'ed child, unlike a normal Bun exit.
const { spawn } = require("node:child_process");

const [role] = process.argv.slice(2);
if (role === "grandchild") {
  console.log(`descendant ${process.pid}`);
  setTimeout(() => {}, 15_000); // Failsafe if job teardown regresses.
} else {
  spawn(process.execPath, [__filename, "grandchild"], {
    stdio: ["ignore", "inherit", "inherit"],
    detached: true,
  }).unref();
}
