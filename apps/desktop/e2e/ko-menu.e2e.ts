import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { scratchHcSession } from "./hc-session.ts";
import { launchOptions } from "./launch.ts";
import { findHc, usualHcDirs, type HostContext } from "../src/main/host-command.ts";

/** The hc this machine has: HC_BIN when the caller pins one, else PATH and the usual install directories. */
function hcHere(): string {
  const context: HostContext = {
    packaged: false,
    resourcesPath: "",
    appPath: "",
    platform: process.platform,
    home: homedir(),
    env: process.env,
  };
  const found = findHc(context, usualHcDirs(context));
  if (found === undefined)
    throw new Error("no herdr-core on this machine: set HC_BIN to an hc 0.1.22 binary before running the desktop e2e");
  return found;
}

let launched: ElectronApplication | undefined;
let cleanup: (() => Promise<void>) | undefined;

function createShortHostStateDir(): string | undefined {
  if (process.platform !== "win32") return undefined;
  const dir = resolve(join(homedir(), `dh-de-${process.pid}`));
  mkdirSync(dir, { recursive: true });
  const user =
    process.env["USERDOMAIN"] && process.env["USERNAME"]
      ? `${process.env["USERDOMAIN"]}\\${process.env["USERNAME"]}`
      : userInfo().username;
  const res = spawnSync(
    "icacls",
    [dir, "/inheritance:r", "/grant:r", `${user}:F`, "NT AUTHORITY\\SYSTEM:F", "BUILTIN\\Administrators:F"],
    { encoding: "utf8", windowsHide: true },
  );
  if (res.status !== 0) {
    throw new Error(`failed to harden desktop e2e state dir ${dir}: ${res.stderr || res.stdout}`);
  }
  return dir;
}

test.beforeAll(async () => {
  const hcPath = hcHere();
  const hc = scratchHcSession(hcPath);
  const userDataRoot = process.env["DORIFACE_QA_USER_DATA"];
  if (userDataRoot !== undefined && userDataRoot !== "") mkdirSync(userDataRoot, { recursive: true });
  const profile = mkdtempSync(join(userDataRoot && userDataRoot !== "" ? userDataRoot : homedir(), "dd-ko-menu-"));
  const hostStateDir = createShortHostStateDir();
  const env = Object.fromEntries(
    Object.entries({
      ...process.env,
      ...hc.env,
      ...(hostStateDir === undefined ? {} : { DORIFACE_HOST_STATE_DIR: hostStateDir }),
    }).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  launched = await electron.launch(await launchOptions([`--user-data-dir=${profile}`], { env }));
  cleanup = async () => {
    await hc.dispose();
    rmSync(profile, { recursive: true, force: true });
    if (hostStateDir !== undefined) rmSync(hostStateDir, { recursive: true, force: true });
  };
});

test.afterAll(async () => {
  try {
    await launched?.close();
  } finally {
    await cleanup?.();
  }
});

interface MenuSummary {
  readonly topLabels: readonly string[];
  readonly shellItems: readonly string[];
  readonly viewItems: readonly string[];
  readonly helpItems: readonly string[];
}

async function readMenuSummary(app: ElectronApplication): Promise<MenuSummary> {
  return await app.evaluate(({ Menu }) => {
    const menu = Menu.getApplicationMenu();
    if (menu === null) throw new Error("application menu is null");
    const shell = menu.items.find((item) => item.label === "셸" || item.label === "Shell");
    const view = menu.items.find((item) => item.label === "보기" || item.label === "View");
    const help = menu.items.find((item) => item.role === "help" || item.label === "Help" || item.label === "도움말");
    return {
      topLabels: menu.items.map((item) => item.label || item.role || item.type),
      shellItems: (shell?.submenu?.items ?? []).map((item) => item.label || item.role || item.type),
      viewItems: (view?.submenu?.items ?? []).map((item) => item.label || item.role || item.type),
      helpItems: (help?.submenu?.items ?? []).map((item) => item.label || item.role || item.type),
    };
  });
}

async function switchDesktopLocale(page: Page, target: "ko" | "en"): Promise<void> {
  const settingsBtn = page
    .getByRole("link", { name: /^(Settings|설정)/ })
    .or(page.getByRole("button", { name: /^(Settings|설정)/ }))
    .first();
  await settingsBtn.click();
  const dialog = page.getByRole("dialog", { name: /^(Settings|설정)$/ });
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole("button", { name: /^(Appearance|모양)$/ })
    .first()
    .click();
  await dialog
    .getByRole("group", { name: /^(Language|언어)$/ })
    .getByRole("button", { name: target === "ko" ? "한국어" : "English", exact: true })
    .click();
  await expect(page.locator("html")).toHaveAttribute("lang", target);
  await dialog
    .getByRole("button", { name: /Close settings|Done, close settings|설정 닫기|완료, 설정 닫기/ })
    .first()
    .click();
  await expect(dialog).toHaveCount(0);
}

test("desktop application menus localize to Korean under isolated doriterm-susemi-qa profile and trigger actions", async () => {
  if (launched === undefined) throw new Error("desktop app did not launch");
  const app = launched;
  const errors: string[] = [];
  const page = await app.firstWindow();
  await page.route("**/storage-mark", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "{}" }),
  );
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });

  await page.getByRole("button", { name: /^(Use this computer|이 컴퓨터 사용)$/ }).click({ timeout: 30_000 });
  await expect(page.locator("html[data-ready]")).toHaveCount(1, { timeout: 20_000 });

  await switchDesktopLocale(page, "ko");

  await expect.poll(async () => (await readMenuSummary(app)).topLabels, { timeout: 10_000 }).toContain("셸");

  const koSummary = await readMenuSummary(app);
  expect(koSummary.topLabels).toContain("보기");
  expect(koSummary.shellItems).toContain("새 탭");
  expect(koSummary.shellItems).toContain("오른쪽 분할");
  expect(koSummary.shellItems).toContain("창 닫기");
  expect(koSummary.shellItems).toContain("탭 닫기");
  expect(koSummary.shellItems).toContain("새 공간");
  expect(koSummary.viewItems).toContain("명령 팔레트…");
  expect(koSummary.viewItems).toContain("기본 글자 크기");
  expect(koSummary.helpItems).toContain("GitHub에서 Doriterm 보기");

  await app.evaluate(({ Menu, BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const view = Menu.getApplicationMenu()?.items.find((item) => item.label === "보기");
    const paletteItem = view?.submenu?.items.find((item) => item.label === "명령 팔레트…");
    if (paletteItem === undefined) throw new Error("missing 명령 팔레트… menu item");
    paletteItem.click({}, win, win?.webContents);
  });

  const palette = page.getByRole("dialog", { name: "명령 팔레트" });
  await expect(palette).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);

  await switchDesktopLocale(page, "en");
  await expect.poll(async () => (await readMenuSummary(app)).topLabels, { timeout: 10_000 }).toContain("Shell");
  const enSummary = await readMenuSummary(app);
  expect(enSummary.viewItems).toContain("Command Palette…");
  expect(errors).toEqual([]);
});
