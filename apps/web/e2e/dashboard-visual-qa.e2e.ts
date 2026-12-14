import { devices, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentRow, startIdleShell } from "./agents.ts";
import { atRest } from "./at-rest.ts";
import { E2E_HOST_PORT, E2E_TOKEN } from "./config.ts";
import { type CrossScrolledAgent, seedDashboardLayout, startCrossScrolledAgent } from "./dashboard-ko-helpers.ts";
import { test } from "./fixtures.ts";
import { clearLayouts } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";

const OUT_DIR = join(import.meta.dirname, "../../../../.omo/evidence/t17-visual");
const ENABLED = process.env["CAPTURE_T17_VISUAL"] === "1";

test.skip(!ENABLED, "runs only with CAPTURE_T17_VISUAL=1");
test.use({ serviceWorkers: "block" });

interface CaptureRecord {
  readonly file: string;
  readonly surface: string;
  readonly viewport: string;
  readonly theme: "light" | "dark";
  readonly locale: "ko" | "en";
  readonly overflowX: boolean;
  readonly scrollables: readonly string[];
}

const records: CaptureRecord[] = [];
const activeShells: string[] = [];
let scrolled: CrossScrolledAgent | undefined;

test.afterEach(() => {
  scrolled?.end();
  scrolled = undefined;
  for (const addr of activeShells.splice(0)) {
    hcOn("host", ["kill", addr]);
  }
});

test.afterAll(() => {
  if (!ENABLED) return;
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(join(OUT_DIR, "manifest.json"), JSON.stringify(records, null, 2), "utf8");
});

async function measureLayout(page: Page): Promise<{ overflowX: boolean; scrollables: string[] }> {
  return await page.evaluate(() => {
    const overflowX = document.documentElement.scrollWidth > document.documentElement.clientWidth;
    const scrollables = [...document.querySelectorAll("*")]
      .filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight)
      .map((el) => {
        if (el.id) return `#${el.id}`;
        const cls = el.getAttribute("class")?.trim();
        return el.tagName.toLowerCase() + (cls ? "." + cls.split(/\s+/).slice(0, 3).join(".") : "");
      })
      .concat(document.scrollingElement && document.scrollingElement.scrollHeight > innerHeight ? ["document"] : []);
    return { overflowX, scrollables };
  });
}

async function openContext(
  browser: Parameters<Parameters<typeof test>[2]>[0]["browser"],
  viewportKind: "1440" | "390",
  theme: "light" | "dark",
  locale: "ko" | "en",
) {
  const { defaultBrowserType: _b, ...iphone } = devices["iPhone 14"];
  const use = viewportKind === "1440" ? { viewport: { width: 1440, height: 900 } } : iphone;
  const context = await browser.newContext({
    ...use,
    colorScheme: theme,
    serviceWorkers: "block",
  });
  await context.addInitScript(
    ([chosenTheme, chosenLocale, conn]) => {
      localStorage.setItem(
        "doriface.appearance",
        JSON.stringify({ mode: chosenTheme, theme: chosenTheme === "light" ? "day" : "night", custom: [] }),
      );
      localStorage.setItem("doriface.locale", chosenLocale);
      localStorage.setItem("doriface.connection", conn);
      localStorage.setItem("doriface.telemetry", JSON.stringify({ consent: "declined" }));
    },
    [
      theme,
      locale,
      JSON.stringify({
        mode: "loopback",
        relayUrl: "",
        directUrl: "",
        hostId: "",
        loopbackUrl: `ws://127.0.0.1:${E2E_HOST_PORT}/v1/hc`,
        token: E2E_TOKEN,
      }),
    ] as const,
  );
  const page = await context.newPage();
  await page.route("**/storage-mark", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "{}" }),
  );
  return { context, page };
}

for (const theme of ["light", "dark"] as const) {
  for (const viewportKind of ["1440", "390"] as const) {
    test(`visual-qa capture ${viewportKind} ${theme}`, async ({ browser }) => {
      mkdirSync(OUT_DIR, { recursive: true });
      clearLayouts();
      seedDashboardLayout();
      if (viewportKind === "1440") {
        const { context, page } = await openContext(browser, viewportKind, theme, "ko");
        try {
          await page.goto("/");
          await expect(page.locator("[data-dashboard-pane]")).toBeVisible({ timeout: 20_000 });
          await page.evaluate(() => document.fonts.ready);
          await atRest(page);
          const dashFile = `dashboard-${viewportKind}-${theme}.png`;
          await page.screenshot({ path: join(OUT_DIR, dashFile), animations: "disabled" });
          records.push({
            file: dashFile,
            surface: "dashboard-ko",
            viewport: "1440x900",
            theme,
            locale: "ko",
            ...(await measureLayout(page)),
          });

          await page.getByRole("link", { name: /^설정/ }).first().click();
          const dialog = page.locator("[data-settings-dialog]");
          await expect(dialog).toBeVisible();
          await dialog.getByRole("navigation", { name: "설정" }).getByRole("button", { name: "모양" }).click();
          await expect(dialog.getByRole("group", { name: "언어" })).toBeVisible({ timeout: 10_000 });
          await atRest(page);
          const setFile = `settings-${viewportKind}-${theme}.png`;
          await page.screenshot({ path: join(OUT_DIR, setFile), animations: "disabled" });
          records.push({
            file: setFile,
            surface: "settings-ko",
            viewport: "1440x900",
            theme,
            locale: "ko",
            ...(await measureLayout(page)),
          });
        } finally {
          await context.close();
        }
      } else {
        const idleAddr = startIdleShell("host", `vqa-idle-${theme}`);
        activeShells.push(idleAddr);
        const { context, page } = await openContext(browser, viewportKind, theme, "ko");
        try {
          await page.goto("/");
          await expect(page.getByRole("heading", { name: "에이전트", level: 1 })).toBeVisible({ timeout: 15_000 });
          await page.evaluate(() => document.fonts.ready);
          await atRest(page);
          const agentsFile = `phone-agents-${viewportKind}-${theme}.png`;
          await page.screenshot({ path: join(OUT_DIR, agentsFile), animations: "disabled" });
          records.push({
            file: agentsFile,
            surface: "phone-agents-ko",
            viewport: "390x844",
            theme,
            locale: "ko",
            ...(await measureLayout(page)),
          });

          await page.getByRole("button", { name: "대시보드" }).first().click();
          await expect(page.locator("[data-dashboard-pane]")).toBeVisible({ timeout: 15_000 });
          await atRest(page);
          const dashFile = `dashboard-${viewportKind}-${theme}.png`;
          await page.screenshot({ path: join(OUT_DIR, dashFile), animations: "disabled" });
          records.push({
            file: dashFile,
            surface: "dashboard-phone-ko",
            viewport: "390x844",
            theme,
            locale: "ko",
            ...(await measureLayout(page)),
          });

          await page.getByRole("button", { name: "작업 공간", exact: true }).click();
          const spaces = page.locator('[data-slot="tab-panel"][data-tab="spaces"]');
          await expect(spaces).toBeVisible();
          await spaces.locator('a[href="/settings"]').click();
          await expect(page.locator("[data-settings-sheet]")).toBeVisible();
          await atRest(page);
          const setFile = `settings-${viewportKind}-${theme}.png`;
          await page.screenshot({ path: join(OUT_DIR, setFile), animations: "disabled" });
          records.push({
            file: setFile,
            surface: "settings-phone-ko",
            viewport: "390x844",
            theme,
            locale: "ko",
            ...(await measureLayout(page)),
          });
        } finally {
          await context.close();
        }

        scrolled = startCrossScrolledAgent(["FOOTER-1", "FOOTER-2"]);
        const waitCtx = await openContext(browser, viewportKind, theme, "ko");
        try {
          await waitCtx.page.goto("/");
          await agentRow(waitCtx.page, scrolled.name, false).click({ timeout: 20_000 });
          const view = waitCtx.page.locator(`[data-terminal="${scrolled.address}"]`);
          await expect(view).toContainText("line-120", { timeout: 15_000 });
          const raise = waitCtx.page.getByRole("button", { name: /^(Show keyboard|키보드 표시)$/ });
          if (await raise.isVisible()) await raise.click();
          await atRest(waitCtx.page);
          scrolled.ask();
          await expect(waitCtx.page.getByRole("group", { name: "대기 중인 에이전트에 응답" })).toBeVisible({
            timeout: 15_000,
          });
          await atRest(waitCtx.page);
          const waitFile = `waiting-card-${viewportKind}-${theme}.png`;
          await waitCtx.page.screenshot({ path: join(OUT_DIR, waitFile), animations: "disabled" });
          records.push({
            file: waitFile,
            surface: "waiting-card-ko",
            viewport: "390x844",
            theme,
            locale: "ko",
            ...(await measureLayout(waitCtx.page)),
          });
        } finally {
          await waitCtx.context.close();
        }
      }
    });
  }
}
