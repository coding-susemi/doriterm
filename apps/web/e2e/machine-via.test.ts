import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { windowsProcessWatch } from "./windows-fixture-job.ts";

// Keep the transport parent alive and outside the runner's job. Only the bridge's own watch can close it.
for (const reason of ["runner exit", "stop file", "missing directory"] as const) {
  test.skipIf(process.platform !== "win32")(`machine-via closes a live pipe on ${reason}`, async () => {
    const dir = mkdtempSync(join(tmpdir(), "via-"));
    const path = `\\\\.\\pipe\\via-${crypto.randomUUID()}`;
    const connection = Promise.withResolvers<Socket>();
    const server = createServer(connection.resolve);
    const runner = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 60000)"]);
    try {
      await new Promise<void>((resolve) => server.listen(path, resolve));
      const deadline = Promise.withResolvers<never>();
      const timer = setTimeout(() => deadline.reject(new Error("bridge timed out")), 3000);
      const via = Bun.spawn(
        [
          process.execPath,
          join(import.meta.dir, "machine-via.ts"),
          dir,
          "test",
          path,
          join(dir, "line.pid"),
          "--runner-pid",
          String(runner.pid),
        ],
        { stdin: "pipe", stdout: "pipe", stderr: "inherit" },
      );
      try {
        const socket = await Promise.race([connection.promise, deadline.promise]);
        const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
        socket.resume();
        const watch = windowsProcessWatch(via.pid);
        try {
          expect(watch.exitedWithin(0)).toBe(false);
          switch (reason) {
            case "runner exit":
              runner.kill("SIGKILL");
              break;
            case "stop file":
              writeFileSync(join(dir, "stop"), "");
              break;
            case "missing directory":
              rmSync(dir, { recursive: true });
              break;
          }
          expect(watch.exitedWithin(2000)).toBe(true);
          await Promise.race([closed, deadline.promise]);
          expect(await via.exited).toBe(0);
        } finally {
          watch.close();
          socket.destroy();
        }
      } finally {
        clearTimeout(timer);
        if (via.exitCode === null) via.kill();
        await via.exited;
      }
    } finally {
      if (runner.exitCode === null) runner.kill();
      await runner.exited;
      server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
