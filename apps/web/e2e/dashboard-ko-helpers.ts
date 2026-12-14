import { expect, type Locator, type Page } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endAgent } from "./agents.ts";
import { getCoreDoc, setCoreDoc } from "./core-doc.ts";
import { removeTerminal, stateOn } from "./ended-terminal.ts";
import { LAYOUT_DOC } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";

const SCROLLED_SCRIPT = join(import.meta.dirname, "fake-scrolled-agent.ts");

/**
 * Every uncaught error the page raises, and every console error that is not a resource the page merely failed to fetch:
 * a missing favicon or theme file is not this suite's subject, and failing on it hides the real assertion. Returns the
 * check to call at the end of the test.
 */
export async function setupCleanPage(page: Page): Promise<() => void> {
  const errors: string[] = [];
  const onPageError = (error: Error): void => void errors.push(`pageerror: ${error.message}`);
  const onConsole = (message: { type(): string; text(): string }): void => {
    const text = message.text();
    if (message.type() === "error" && !text.includes("Failed to load resource")) errors.push(`console.error: ${text}`);
  };
  page.on("pageerror", onPageError);
  page.on("console", onConsole);
  return () => {
    page.off("pageerror", onPageError);
    page.off("console", onConsole);
    expect(errors, `unexpected browser console/page errors:\n${errors.join("\n")}`).toEqual([]);
  };
}

export function seedDashboardLayout(tabId = "tb-dash", paneId = "p-dash"): void {
  setCoreDoc(LAYOUT_DOC, {
    spaces: [
      {
        folder: "/tmp",
        id: "spc-dash",
        name: "Dashboard",
        tabs: [
          {
            id: tabId,
            name: "Dashboard",
            root: {
              id: tabId,
              type: "row",
              children: [
                {
                  id: paneId,
                  type: "block",
                  content: {
                    mod: "doriterm.dashboard",
                    props: { v: 1, sourceCoreId: "core-e2e", sourceId: "omo-root", sessionId: "ses-e2e-01" },
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

/**
 * Picks the interface language in Settings, which is a wide-screen dialog with a section nav: the phone sheet lists its
 * sections instead, so the pick happens at 1440 and the test's own viewport comes back afterwards.
 */
export async function switchLocaleInSettings(page: Page, target: "ko" | "en"): Promise<void> {
  const before = page.viewportSize();
  await page.setViewportSize({ width: 1440, height: 900 });
  try {
    await page
      .getByRole("link", { name: /^(Settings|설정)/ })
      .first()
      .click();
    const dialog = page.locator("[data-settings-dialog]");
    await expect(dialog).toBeVisible();
    const nav = dialog.getByRole("navigation", { name: /^(Settings|설정)$/ });
    await nav.getByRole("button", { name: /^(Appearance|모양)$/ }).click();
    await dialog
      .getByRole("group", { name: /^(Language|언어)$/ })
      .getByRole("button", { name: target === "ko" ? "한국어" : "English", exact: true })
      .click();
    await expect(page.locator("html")).toHaveAttribute("lang", target);
    await dialog
      .getByRole("button", { name: /^(Close settings|설정 닫기)$/ })
      .first()
      .click();
    await expect(dialog).toHaveCount(0);
  } finally {
    if (before !== null) await page.setViewportSize(before);
  }
}

export interface CrossScrolledAgent {
  readonly name: string;
  readonly address: string;
  readonly ask: () => void;
  readonly end: () => void;
}

/**
 * The Windows twin of scrolled-agent.ts, which needs `mkfifo`: this one takes its step from a file the spec writes, and
 * prints the same 120 lines, the same `Continue? [Y/n]` prompt and the same footer rows under it.
 */
export function startCrossScrolledAgent(footer: readonly string[]): CrossScrolledAgent {
  const dir = mkdtempSync(join(tmpdir(), "df-scrolled-bun-"));
  const flag = join(dir, "step");
  const name = `scrolled-bun-${crypto.randomUUID().slice(0, 6)}`;
  const bun = process.env["BUN_BIN"] ?? "bun";
  const out = hcOn("host", [
    "run",
    "--bg",
    "--name",
    name,
    "--label",
    "space=api",
    "--",
    bun,
    SCROLLED_SCRIPT,
    flag,
    ...footer,
  ]);
  const started: unknown = JSON.parse(out);
  if (typeof started !== "object" || started === null || !("address" in started)) throw new Error(out);
  const address = String(started.address);
  return {
    name,
    address,
    ask: () => writeFileSync(`${flag}.go`, "ask\n"),
    end: () => {
      if (stateOn("host", address) === "live") endAgent("host", address);
      else removeTerminal("host", address);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** A row of the live screen that the pane's own box must hold, so a card that grew over it is caught. */
export async function expectScrolledRowVisible(view: Locator, text: string): Promise<void> {
  const at = await view.evaluate((element, wanted) => {
    const rows = [...element.querySelectorAll(".term-row:not(.term-scrollback-row)")];
    const row = rows.find((each) => (each.textContent ?? "").includes(wanted));
    const pane = element.parentElement;
    if (row === undefined || pane === null) return null;
    const rowBox = row.getBoundingClientRect();
    const paneBox = pane.getBoundingClientRect();
    return { top: rowBox.top, bottom: rowBox.bottom, paneTop: paneBox.top, paneBottom: paneBox.bottom };
  }, text);
  expect(at, `live row "${text}" must be above the waiting card`).not.toBeNull();
  if (at === null) return;
  expect(at.top).toBeGreaterThanOrEqual(at.paneTop - 1);
  expect(at.bottom).toBeLessThanOrEqual(at.paneBottom + 1);
}

/** The terminals of other machines the saved tab shows as borrowed panes, each as its block names it. */
export function borrowedDashboardBlocks(tabId: string): unknown[] {
  const found: unknown[] = [];
  const walk = (node: unknown): void => {
    if (typeof node !== "object" || node === null) return;
    if (Array.isArray(node)) return node.forEach(walk);
    const content = "content" in node ? node.content : undefined;
    if (typeof content === "object" && content !== null && "mod" in content && content.mod === "doriterm.terminal") {
      found.push("props" in content ? content.props : null);
    }
    Object.values(node).forEach(walk);
  };
  const doc = getCoreDoc(LAYOUT_DOC);
  const spaces =
    typeof doc === "object" && doc !== null && "spaces" in doc && Array.isArray(doc.spaces) ? doc.spaces : [];
  for (const space of spaces) {
    const tabs: unknown = typeof space === "object" && space !== null && "tabs" in space ? space.tabs : [];
    for (const each of Array.isArray(tabs) ? tabs : []) {
      if (typeof each === "object" && each !== null && "id" in each && each.id === tabId) walk(each);
    }
  }
  return found;
}
