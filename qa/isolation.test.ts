import { describe, expect, test } from "bun:test";
import {
  childEnvironment,
  hardenStateDirAcl,
  isolateDesktopCommand,
  IsolationRefused,
  qaHostStateDir,
  win32AclCommand,
  type QaIsolation,
} from "./isolation.ts";

const isolation: QaIsolation = {
  bunBin: "C:/qa/tools/bun-1.4.5/bun.exe",
  cacheDir: "C:/qa/cache",
  profile: "doriterm-susemi-qa",
  stateRoot: "C:/qa/state",
  tmpDir: "C:/qa/tmp",
  userDataDir: "C:/qa/user-data",
  qaRoot: "C:/qa",
};

const hostStateDir = qaHostStateDir(isolation.stateRoot, isolation.profile);
const userDataFlag = `--user-data-dir=${isolation.userDataDir}`;

describe("childEnvironment", () => {
  test("gives the host the QA profile's own state dir", () => {
    expect(childEnvironment({ PATH: "C:/Windows" }, isolation)["DORIFACE_HOST_STATE_DIR"]).toBe(hostStateDir);
  });

  test("refuses an ambient host state dir that leaves the QA profile", () => {
    expect(() =>
      childEnvironment({ DORIFACE_HOST_STATE_DIR: "C:/Users/USER/.local/state/doriface-host" }, isolation),
    ).toThrow(IsolationRefused);
    expect(() =>
      childEnvironment({ DORIFACE_HOST_STATE_DIR: "C:/Users/USER/.local/state/doriface-host" }, isolation),
    ).toThrow("DORIFACE_HOST_STATE_DIR");
  });

  test("accepts the ambient path only when it is already the QA state dir", () => {
    expect(childEnvironment({ DORIFACE_HOST_STATE_DIR: hostStateDir }, isolation)["DORIFACE_HOST_STATE_DIR"]).toBe(
      hostStateDir,
    );
  });

  test("still refuses ambient cache and profile overrides", () => {
    expect(() => childEnvironment({ BUN_INSTALL_CACHE_DIR: "C:/Users/USER/.bun/install/cache" }, isolation)).toThrow(
      "BUN_INSTALL_CACHE_DIR",
    );
    expect(() => childEnvironment({ DORITERM_PROFILE: "default" }, isolation)).toThrow("DORITERM_PROFILE");
  });
});

describe("isolateDesktopCommand", () => {
  test("appends the QA user data dir to an Electron command", () => {
    const command = ["C:/doriterm/node_modules/electron/dist/electron.exe", "apps/desktop"];
    expect(isolateDesktopCommand(command, isolation)).toEqual([...command, userDataFlag]);
    expect(isolateDesktopCommand(["C:/doriterm/node_modules/electron/cli.js", "."], isolation).at(-1)).toBe(
      userDataFlag,
    );
  });

  test("appends the QA user data dir to a desktop app command", () => {
    const command = ["bun", "run", "--cwd", "apps/desktop", "package"];
    expect(isolateDesktopCommand(command, isolation)).toEqual([...command, userDataFlag]);
  });

  test("keeps an isolated user data dir already present", () => {
    const command = ["C:/doriterm/Doriterm.exe", userDataFlag];
    expect(isolateDesktopCommand(command, isolation)).toEqual(command);
    const separated = ["C:/doriterm/Doriterm.exe", "--user-data-dir", isolation.userDataDir];
    expect(isolateDesktopCommand(separated, isolation)).toEqual(separated);
  });

  test("refuses a user data dir outside the QA root", () => {
    const command = ["electron", "--user-data-dir=C:/Users/USER/AppData/Roaming/Doriterm"];
    expect(() => isolateDesktopCommand(command, isolation)).toThrow(IsolationRefused);
    expect(() => isolateDesktopCommand(command, isolation)).toThrow("--user-data-dir");
  });

  test("refuses a QA user data dir when the root does not cover it", () => {
    expect(() => isolateDesktopCommand(["electron"], { ...isolation, userDataDir: "C:/elsewhere/user-data" })).toThrow(
      "not under the QA root",
    );
  });

  test("leaves commands that are not desktop alone", () => {
    const command = ["bun", "run", "typecheck"];
    expect(isolateDesktopCommand(command, isolation)).toEqual(command);
  });

  test("leaves Playwright test:e2e runner commands alone while DORIFACE_QA_USER_DATA stays exported", () => {
    const command = ["bun", "run", "--cwd", "apps/desktop", "test:e2e", "e2e/ko-menu.e2e.ts"];
    expect(isolateDesktopCommand(command, isolation)).toEqual(command);
  });
});

describe("hardenStateDirAcl", () => {
  test("builds /inheritance:r icacls command on win32 and skips on linux", () => {
    const seen: (readonly string[])[] = [];
    const cmd = hardenStateDirAcl("C:/qa/state/doriface-host-profiles/doriterm-susemi-qa", {
      platform: "win32",
      principal: "SUSEMI\\USER",
      run: (args) => {
        seen.push(args);
        return { exitCode: 0, stderr: "" };
      },
    });
    expect(cmd).toEqual(win32AclCommand("C:/qa/state/doriface-host-profiles/doriterm-susemi-qa", "SUSEMI\\USER"));
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain("/inheritance:r");
    expect(seen[0]).toContain("SUSEMI\\USER:F");

    const inherited = win32AclCommand("C:/qa/tmp", "SUSEMI\\USER", { inheritToChildren: true });
    expect(inherited).toContain("SUSEMI\\USER:(OI)(CI)F");

    expect(
      hardenStateDirAcl("/tmp/qa-state", {
        platform: "linux",
        run: () => ({ exitCode: 1, stderr: "should not run" }),
      }),
    ).toBeNull();
  });

  test("throws IsolationRefused when icacls exits non-zero", () => {
    expect(() =>
      hardenStateDirAcl("C:/qa/state/broken", {
        platform: "win32",
        principal: "SUSEMI\\USER",
        run: () => ({ exitCode: 5, stderr: "Access is denied." }),
      }),
    ).toThrow(IsolationRefused);
  });
});
