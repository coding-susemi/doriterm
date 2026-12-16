import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { join } from "node:path";

const [dir, name, socketPath, linePid] = process.argv.slice(2, 6);
if (!dir || !name || !socketPath || !linePid) {
  console.error("usage: machine-via.ts <dir> <name> <socket> <line-pid>");
  process.exit(2);
}

const windows = process.platform === "win32" ? await import("./windows-fixture-job.ts") : undefined;
const runnerPid = Number(process.argv[6] === "--runner-pid" ? process.argv[7] : process.env["E2E_RUNNER_PID"]);
if (windows && (!Number.isInteger(runnerPid) || runnerPid <= 0 || runnerPid > 0xffff_ffff)) {
  console.error("machine-via requires a valid --runner-pid on Windows");
  process.exit(2);
}
const runner = windows?.windowsParentWatch(runnerPid);
const parent = windows?.windowsParentWatch(process.ppid);
process.once("exit", () => {
  runner?.close();
  parent?.close();
});
let line: Socket | undefined;
const checkStop = (): void => {
  if (!existsSync(dir) || existsSync(join(dir, "stop")) || runner?.alive() === false || parent?.alive() === false) {
    line?.destroy();
    // A late dial must signal refusal; an established connection can close normally.
    process.exit(line === undefined ? 1 : 0);
  }
};

checkStop();
// Watch from the start of the dial, not only after a simulated slow dial has finished sleeping.
setInterval(checkStop, windows ? 250 : 500).unref();

let mode = "";
try {
  mode = readFileSync(join(dir, "switch"), "utf8").trim();
} catch (error) {
  if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
}

if (mode === "off") {
  console.error(`${name} is switched off`);
  process.exit(1);
}
if (mode === "login") {
  console.error("Permission denied (publickey,password).");
  process.exit(255);
}
if (mode === "slow") {
  appendFileSync(join(dir, "dialing"), `${process.pid}\n`);
  await Bun.sleep(10_000);
  checkStop();
}

checkStop();
appendFileSync(linePid, `${process.pid}\n`);

const socket = createConnection(socketPath);
line = socket;
socket.on("error", (error) => {
  console.error(error.message);
  process.exit(1);
});
socket.on("close", () => process.exit(0));
process.stdin.on("end", () => socket.end());
process.stdout.on("error", (error) => socket.destroy(error));
process.stdin.pipe(socket);
socket.pipe(process.stdout);
