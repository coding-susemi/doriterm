import { existsSync, watch } from "node:fs";
import { basename, dirname } from "node:path";

const [flagFile, ...footer] = process.argv.slice(2);
if (flagFile === undefined) throw new Error("usage: fake-scrolled-agent.ts <flag-file> [footer...]");

const ESC = "\u001B";
const report = (fields: string) => process.stdout.write(`${ESC}]7501;${fields}${ESC}\\`);

report("state=working:app=demo-agent");
for (let i = 1; i <= 120; i++) {
  process.stdout.write(`line-${String(i).padStart(3, "0")}\r\n`);
}

let asked = false;
const triggerAsk = (): void => {
  if (asked) return;
  asked = true;
  report("state=blocked:kind=permission:app=demo-agent");
  const below = footer.length === 0 ? "" : `\r\n${footer.join("\r\n")}${ESC}[${footer.length}A${ESC}[17G`;
  process.stdout.write(`Continue? [Y/n] ${below}`);
};

const goName = `${basename(flagFile)}.go`;
const goPath = `${flagFile}.go`;
if (existsSync(goPath)) {
  triggerAsk();
} else {
  const watcher = watch(dirname(flagFile), (_event, file) => {
    if (file !== goName) return;
    watcher.close();
    triggerAsk();
  });
}

process.stdin.setRawMode(true);
process.stdin.on("data", (bytes: Buffer) => {
  if (bytes.toString("utf8").includes("\r")) {
    process.stdout.write("\r\ncontinuing\r\n");
    report("state=working:app=demo-agent");
  }
});
