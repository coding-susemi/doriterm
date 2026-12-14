import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { createConnection } from "node:net";
import { dirname, join } from "node:path";

const [dir, name, socketPath, linePid] = process.argv.slice(2, 6);
if (!dir || !name || !socketPath || !linePid) {
  console.error("usage: machine-via.ts <dir> <name> <socket> <line-pid>");
  process.exit(2);
}

const checkStop = (): void => {
  if (!existsSync(dir)) {
    console.error(`${name} is stopped`);
    process.exit(1);
  }
};

checkStop();
// Watch from the start of the dial, not only after a simulated slow dial has finished sleeping.
setInterval(checkStop, 500).unref();

let mode = "";
try {
  mode = readFileSync(join(dir, "switch"), "utf8").trim();
} catch {
  mode = "";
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

mkdirSync(dirname(linePid), { recursive: true });
appendFileSync(linePid, `${process.pid}\n`);

const socket = createConnection(socketPath);
socket.on("error", (error) => {
  console.error(error.message);
  process.exit(1);
});
socket.on("close", () => process.exit(0));
process.stdin.on("end", () => socket.end());
process.stdout.on("error", (error) => socket.destroy(error));
process.stdin.pipe(socket);
socket.pipe(process.stdout);
