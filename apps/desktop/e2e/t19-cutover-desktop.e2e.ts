import { chromium, expect, test, type Browser, type Page } from "@playwright/test";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DESKTOP_TELEMETRY_FILE } from "../src/main/telemetry.ts";

const ENABLED = process.env["T19_CUTOVER_E2E"] === "1";

let appProc: ChildProcess | undefined;
let cdpBrowser: Browser | undefined;
let userDataDir: string | undefined;

async function switchLocaleKo(page: Page): Promise<void> {
  const current = await page.locator("html").getAttribute("lang");
  if (current === "ko") return;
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
    .getByRole("button", { name: "한국어", exact: true })
    .click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ko");
  await dialog
    .getByRole("button", { name: /Close settings|Done, close settings|설정 닫기|완료, 설정 닫기/ })
    .first()
    .click();
  await expect(dialog).toHaveCount(0);
}

async function waitForAppDocument(wsEndpoint: string): Promise<void> {
  const socket = new WebSocket(wsEndpoint);
  let nextId = 0;
  const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string): void => {
    nextId += 1;
    socket.send(JSON.stringify({ id: nextId, method, params, ...(sessionId ? { sessionId } : {}) }));
  };
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        socket.close();
      } catch {}
      reject(new Error(`app://doriface document did not appear in 20s on ${wsEndpoint}`));
    }, 20_000);
    socket.addEventListener("open", () => {
      send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    });
    socket.addEventListener("message", (ev) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      if (msg["method"] === "Target.attachedToTarget") {
        const params = msg["params"] as Record<string, unknown> | undefined;
        const targetInfo = params?.["targetInfo"] as Record<string, unknown> | undefined;
        const sessionId = params?.["sessionId"];
        if (targetInfo?.["type"] === "page" && typeof sessionId === "string") {
          send("Runtime.enable", {}, sessionId);
        }
      }
      if (msg["method"] === "Runtime.executionContextCreated") {
        const params = msg["params"] as Record<string, unknown> | undefined;
        const context = params?.["context"] as Record<string, unknown> | undefined;
        if (context?.["origin"] === "app://doriface") {
          clearTimeout(timer);
          socket.close();
          resolve();
        }
      }
    });
    socket.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error(`CDP preflight socket error on ${wsEndpoint}`));
    });
    socket.addEventListener("close", () => {
      clearTimeout(timer);
      reject(new Error(`CDP preflight socket closed before app://doriface appeared`));
    });
  });
}

test.beforeAll(async () => {
  if (!ENABLED) return;
  const executable = process.env["DORIFACE_E2E_EXECUTABLE"];
  if (executable === undefined || executable === "") {
    throw new Error("T19_CUTOVER_E2E needs DORIFACE_E2E_EXECUTABLE");
  }
  const userDataRoot = process.env["DORIFACE_QA_USER_DATA"];
  if (userDataRoot !== undefined && userDataRoot !== "") mkdirSync(userDataRoot, { recursive: true });
  userDataDir = mkdtempSync(join(userDataRoot && userDataRoot !== "" ? userDataRoot : tmpdir(), "dd-t19-desktop-"));
  writeFileSync(
    join(userDataDir, DESKTOP_TELEMETRY_FILE),
    JSON.stringify({ consent: "declined", analyticsEnabled: false, crashReportingEnabled: false }),
  );
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined && !entry[0].startsWith("HERDR_"),
    ),
  );
  appProc = spawn(executable, ["--remote-debugging-port=0", `--user-data-dir=${userDataDir}`, "--lang=ko"], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const { cdpHttpUrl, cdpWsUrl } = await new Promise<{ cdpHttpUrl: string; cdpWsUrl: string }>((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error(`Doriterm.exe CDP did not listen in 20s\n${buf}`)), 20_000);
    const onData = (chunk: Buffer) => {
      buf += String(chunk);
      const match = buf.match(/DevTools listening on (ws:\/\/(127\.0\.0\.1:\d+)\/\S+)/);
      if (match?.[1] && match[2]) {
        clearTimeout(timer);
        resolve({ cdpHttpUrl: `http://${match[2]}`, cdpWsUrl: match[1] });
      }
    };
    appProc?.stdout?.on("data", onData);
    appProc?.stderr?.on("data", onData);
    appProc?.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Doriterm.exe exited early (${String(code)})\n${buf}`));
    });
  });
  await waitForAppDocument(cdpWsUrl);
  cdpBrowser = await chromium.connectOverCDP(cdpHttpUrl);
});

test.afterAll(async () => {
  try {
    await cdpBrowser?.close();
  } finally {
    if (appProc?.pid) {
      spawnSync("taskkill", ["/PID", String(appProc.pid), "/T", "/F"], { windowsHide: true });
    }
    if (userDataDir !== undefined) rmSync(userDataDir, { recursive: true, force: true });
  }
});

test("unpacked Doriterm.exe opens Korean native doriterm.dashboard alongside live susemi-dori hc terminal with 0 herdr", async () => {
  test.setTimeout(120_000);
  test.skip(!ENABLED, "runs only with T19_CUTOVER_E2E=1");
  if (cdpBrowser === undefined) throw new Error("unpacked Doriterm.exe did not connect");

  const context = cdpBrowser.contexts()[0];
  if (context === undefined) throw new Error("no CDP browser context");
  const page = context.pages()[0] ?? (await context.waitForEvent("page", { timeout: 20_000 }));
  const errors: string[] = [];
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route("**/storage-mark", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "{}" }),
  );
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error" && !msg.text().includes("Failed to load resource")) {
      errors.push(`console.error: ${msg.text()}`);
    }
  });

  await page.getByRole("button", { name: /^(Use this computer|이 컴퓨터 사용)$/ }).click({ timeout: 30_000 });
  await expect(page.locator("html[data-ready]")).toHaveCount(1, { timeout: 25_000 });

  await switchLocaleKo(page);

  await page.getByRole("button", { name: /^(새 터미널|New terminal)$/ }).click({ timeout: 20_000 });
  await expect(page.locator("[data-terminal]").first()).toBeVisible({ timeout: 25_000 });

  await page.getByRole("button", { name: /^(새 탭|New tab)$/ }).click({ timeout: 10_000 });
  await page.getByRole("menuitem", { name: /^(대시보드|Dashboard)/ }).click({ timeout: 10_000 });

  const dash = page.locator("[data-dashboard-pane]");
  await expect(dash).toBeVisible({ timeout: 20_000 });
  await expect(dash).toHaveAttribute("data-layout", "desktop-4pane");
  await expect(dash).toHaveAttribute("data-ratios", "28:28:30");
  await expect(dash.getByRole("heading", { name: "대시보드" })).toBeVisible();
  await expect(dash).toHaveAttribute("data-follow", "on");
  await expect(dash.getByRole("button", { name: /따라가기/ })).toHaveCount(0);
  await expect(dash.getByRole("searchbox")).toHaveCount(0);
  await expect(dash.getByRole("button", { name: "터미널 포커스" })).toHaveCount(0);
  await expect(dash.getByRole("button", { name: "터미널 열기" })).toHaveCount(0);
  await expect(dash.getByRole("region", { name: "할 일" })).toBeVisible();
  await expect(dash.getByRole("region", { name: "협업" })).toBeVisible();
  await expect(dash.getByRole("region", { name: "워커" })).toBeVisible();
  await expect(dash.getByRole("region", { name: "작업 그래프" })).toBeVisible();

  await expect(page.getByRole("tab")).toHaveCount(1, { timeout: 10_000 });

  const paletteBtn = page.getByRole("button", { name: /^(Command palette|명령 팔레트)$/ }).first();
  if (await paletteBtn.isVisible()) {
    await paletteBtn.click();
  } else {
    await page.keyboard.press("Control+Shift+P");
  }
  const palette = page.getByRole("dialog", { name: "명령 팔레트" });
  await expect(palette).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);

  const shotPath = process.env["T19_SCREENSHOT_PATH"];
  if (shotPath !== undefined && shotPath !== "") {
    await page.screenshot({ path: shotPath, animations: "disabled" });
  }

  expect(errors).toEqual([]);
});
