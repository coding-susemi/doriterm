import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { agentRow, startIdleShell } from "./agents.ts";
import { atRest } from "./at-rest.ts";
import { machineCore, setCoreDoc } from "./core-doc.ts";
import {
  borrowedDashboardBlocks,
  type CrossScrolledAgent,
  expectScrolledRowVisible,
  seedDashboardLayout,
  setupCleanPage,
  startCrossScrolledAgent,
  switchLocaleInSettings,
} from "./dashboard-ko-helpers.ts";
import { afterPeriodSteps, type RecordedStep } from "./korean-ime-recorded.ts";
import { replay } from "./korean-ime-replay.ts";
import { LAYOUT_DOC, paneOf } from "./layout-doc.ts";
import { MACHINE_NAME } from "./machine.ts";
import { hcOn } from "./machine-switch.ts";
import { PHONE } from "./phone-key-bar.ts";
import { rows } from "./sidebar-measure.ts";
import { drawnUnderSettings, workspaceInert } from "./under-settings.ts";

test.use({ serviceWorkers: "block" });

const DESKTOP = { width: 1440, height: 900 };
const FAULT_MODE = process.env["E2E_FAULT_TEST"] === "1";

const activeShells: { readonly core: "host" | "machine"; readonly address: string }[] = [];
let scrolledAgent: CrossScrolledAgent | undefined;

test.afterEach(() => {
  scrolledAgent?.end();
  scrolledAgent = undefined;
  for (const { core, address } of activeShells.splice(0)) hcOn(core, ["kill", address]);
});

const dashboard = (page: Page) => page.locator("[data-dashboard-pane]");

test("dual-locale en/ko DashboardPane: 28:28:30 at 1440, four role tabs at 390, Follow OFF, NFC filtering and Korean settings search", async ({
  page,
}) => {
  const verifyClean = await setupCleanPage(page);
  seedDashboardLayout();
  await page.setViewportSize(DESKTOP);
  await page.goto("/");

  const dash = dashboard(page);
  await expect(dash).toBeVisible({ timeout: 20_000 });
  await expect(dash).toHaveAttribute("data-layout", "desktop-4pane");
  await expect(dash).toHaveAttribute("data-ratios", "28:28:30");
  const columns = await page.locator('[data-desktop-columns="28:28:30"]').evaluate((element) => {
    const [collab, workers, dag] = getComputedStyle(element)
      .gridTemplateColumns.split(/\s+/)
      .map((px) => Number.parseFloat(px));
    const total = (collab ?? 0) + (workers ?? 0) + (dag ?? 0);
    return { collab: (collab ?? 0) / total, workers: (workers ?? 0) / total, dag: (dag ?? 0) / total };
  });
  expect(columns.collab).toBeCloseTo(28 / 86, 2);
  expect(columns.workers).toBeCloseTo(28 / 86, 2);
  expect(columns.dag).toBeCloseTo(30 / 86, 2);

  await expect(dash).toHaveAttribute("data-follow", "on");
  await dash.getByRole("button", { name: "Auto-follow active item" }).click();
  await expect(dash).toHaveAttribute("data-follow", "off");
  await expect(dash.getByRole("button", { name: "Auto-follow active item" })).toHaveAttribute("aria-pressed", "false");
  await expect(dash).toContainText("Follow OFF");

  const decomposed = "\u1112\u1161\u11ab\u1100\u1173\u11af";
  const composed = "한글";
  const filter = dash.getByRole("searchbox", { name: "Filter dashboard" });
  await filter.fill(decomposed);
  await expect(filter).toHaveValue(composed);
  await expect(dash).toContainText(`No items match “${composed}”`);

  await switchLocaleInSettings(page, "ko");
  await expect(dash).toHaveAttribute("data-follow", "off");
  await expect(dash).toContainText("따라가기 꺼짐");
  await expect(dash.getByRole("searchbox", { name: "대시보드 필터" })).toHaveValue(composed);
  await expect(dash).toContainText(`“${composed}”와 일치하는 항목이 없습니다`);

  await page.getByRole("link", { name: /^설정/ }).first().click();
  const settings = page.locator("[data-settings-dialog]");
  await expect(settings).toBeVisible();
  const nav = settings.getByRole("navigation", { name: "설정" });
  const search = settings.getByRole("searchbox", { name: "검색 설정" });
  await search.fill("테마");
  await expect(nav.getByRole("button", { name: "모양" })).toBeVisible();
  await expect(nav.getByRole("button", { name: "키 바" })).toHaveCount(0);
  await search.fill("커서");
  await expect(settings.getByRole("region", { name: "일치하는 설정" }).getByRole("button").first()).toBeVisible();
  await search.fill("없는설정");
  await expect(nav).toContainText('"없는설정"와 일치하는 설정이 없습니다');
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await settings.getByRole("button", { name: "설정 닫기" }).first().click();
  await expect(settings).toHaveCount(0);

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "ko");
  await expect(dash).toHaveAttribute("data-follow", "off");
  await expect(dash.getByRole("searchbox", { name: "대시보드 필터" })).toHaveValue(composed);

  await page.setViewportSize(PHONE.viewport);
  await expect(page.getByRole("navigation", { name: "섹션" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "대시보드" }).first().click();
  await expect(dash).toHaveAttribute("data-layout", "phone-tabs");
  const koTabs = dash.getByRole("tablist", { name: "대시보드" });
  const verifyKoTab = async ([role, label]: readonly [string, string]) => {
    const tab = koTabs.getByRole("tab", { name: label });
    await expect(tab).toBeVisible();
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await expect(dash.locator(`[data-role-tab="${role}"]`)).toHaveAttribute("aria-selected", "true");
  };
  await verifyKoTab(["todo", "할 일"]);
  await verifyKoTab(["collab", "협업"]);
  await verifyKoTab(["workers", "워커"]);
  await verifyKoTab(["dag", "작업 그래프"]);

  await switchLocaleInSettings(page, "en");
  await expect(dash).toHaveAttribute("data-layout", "phone-tabs", { timeout: 15_000 });
  await expect(dash).toHaveAttribute("data-follow", "off");
  await expect(dash.getByRole("searchbox", { name: "Filter dashboard" })).toHaveValue(composed);
  const enTabs = dash.getByRole("tablist", { name: "Dashboard" });
  await Promise.all(
    ["Todo", "Collab", "Workers", "DAG"].map((label) => expect(enTabs.getByRole("tab", { name: label })).toBeVisible()),
  );
  verifyClean();
});

test("#3695: another machine's agent dragged beside the DashboardPane becomes a borrowed pane, kept over a reload", async ({
  page,
}) => {
  const verifyClean = await setupCleanPage(page);
  const away = startIdleShell("machine", "away-dash");
  activeShells.push({ core: "machine", address: away });
  const far = `${MACHINE_NAME}/${away}`;
  seedDashboardLayout("tb-dash-drag", "p-dash");
  await page.addInitScript(() => localStorage.setItem("doriface.locale", "ko"));
  await page.setViewportSize(DESKTOP);
  await page.goto("/");

  const dash = dashboard(page);
  await expect(dash).toBeVisible({ timeout: 20_000 });
  const sidebar = page.getByRole("complementary", { name: "작업 공간" });
  const remote = rows(sidebar).filter({ has: page.locator('[data-floor="name"][title="away-dash"]') });
  await expect(remote).toBeVisible({ timeout: 30_000 });
  const from = await remote.boundingBox();
  const onto = await dash.boundingBox();
  if (from === null || onto === null) throw new Error("no row or dashboard box to drag between");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(onto.x + onto.width * 0.92, onto.y + onto.height * 0.5, { steps: 16 });
  await expect(page.locator("[data-pane-drop]")).toHaveAttribute("data-pane-drop", "right");
  await page.mouse.up();
  await expect(page.locator("[data-pane-drop]")).toHaveCount(0);

  await expect(paneOf(page, far)).toHaveAttribute("data-focused", "true", { timeout: 15_000 });
  const machine = JSON.parse(hcOn("machine", ["server", "status", "--json"])) as { core: { id: string } };
  expect(machineCore(MACHINE_NAME)).toBe(machine.core.id);
  await expect
    .poll(() => borrowedDashboardBlocks("tb-dash-drag"), { timeout: 15_000 })
    .toEqual([{ machine: machine.core.id, terminal: away }]);

  const [beside, borrowed] = [await dash.boundingBox(), await paneOf(page, far).boundingBox()];
  if (beside === null || borrowed === null) throw new Error("no split boxes");
  expect(borrowed.x).toBeGreaterThan(beside.x);

  await page.keyboard.type("echo borrowed-dash-99");
  await page.keyboard.press("Enter");
  await expect(paneOf(page, far)).toContainText("borrowed-dash-99", { timeout: 15_000 });
  await page.reload();
  await expect(paneOf(page, far)).toContainText("borrowed-dash-99", { timeout: 20_000 });
  verifyClean();
});

for (const locale of ["ko", "en"] as const) {
  test(`#3696 (${locale}): the Waiting-for-input card keeps the terminal at its end and its cursor rows above the card`, async ({
    page,
  }) => {
    const verifyClean = await setupCleanPage(page);
    scrolledAgent = startCrossScrolledAgent(["FOOTER-1", "FOOTER-2"]);
    await page.addInitScript((picked) => localStorage.setItem("doriface.locale", picked), locale);
    await page.setViewportSize(PHONE.viewport);
    await page.goto("/");

    await agentRow(page, scrolledAgent.name, false).click({ timeout: 20_000 });
    const view = page.locator(`[data-terminal="${scrolledAgent.address}"]`);
    await expect(view).toContainText("line-120", { timeout: 15_000 });
    const raise = page.getByRole("button", { name: /^(Show keyboard|키보드 표시)$/ });
    if (await raise.isVisible()) await raise.click();
    await atRest(page);
    await expect
      .poll(() => view.evaluate((screen) => screen.scrollHeight - screen.scrollTop - screen.clientHeight))
      .toBeLessThan(5);

    scrolledAgent.ask();
    const card = page.getByRole("group", {
      name: locale === "ko" ? "대기 중인 에이전트에 응답" : "Answer the waiting agent",
    });
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card).toContainText(locale === "ko" ? "확인 필요" : "Needs you");
    await atRest(page);

    const [screen, cardBox] = [await view.locator("..").boundingBox(), await card.boundingBox()];
    if (screen === null || cardBox === null) throw new Error("no screen or card box");
    expect(cardBox.y).toBeGreaterThanOrEqual(screen.y + screen.height - 1);
    await expect
      .poll(() => view.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight))
      .toBeLessThan(5);
    await expectScrolledRowVisible(view, "Continue? [Y/n]");
    await expectScrolledRowVisible(view, "FOOTER-1");
    await expectScrolledRowVisible(view, "FOOTER-2");
    verifyClean();
  });
}

test("#3791/#3792 (ko): Settings and the Command Palette enter from their own control, and the Spaces panel behind Settings is kept, inert and unpainted", async ({
  page,
}) => {
  const verifyClean = await setupCleanPage(page);
  await page.addInitScript(() => localStorage.setItem("doriface.locale", "ko"));
  await page.setViewportSize(PHONE.viewport);
  await page.goto("/");
  await expect(page.locator("html[data-ready]")).toHaveCount(1, { timeout: 20_000 });
  await page.getByRole("button", { name: "작업 공간", exact: true }).click();
  const spaces = page.locator('[data-slot="tab-panel"][data-tab="spaces"]');
  await expect(spaces).toBeVisible();
  await atRest(page);

  const fromSpaces = await spaces.evaluate(async (panel) => {
    const gear = panel.querySelector<HTMLAnchorElement>('a[href="/settings"]');
    if (gear === null) throw new Error("Spaces has no Settings gear");
    const center = gear.getBoundingClientRect();
    const arrived = new Promise<Element>((resolve) => {
      const observer = new MutationObserver(() => {
        const sheet = document.querySelector("[data-settings-sheet]");
        if (sheet === null) return;
        observer.disconnect();
        resolve(sheet);
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    gear.click();
    const sheet = await arrived;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const slide = sheet
      .getAnimations()
      .find((animation) => animation instanceof CSSTransition && animation.transitionProperty === "transform");
    if (slide === undefined) throw new Error("Settings did not slide in");
    slide.pause();
    slide.currentTime = Number(slide.effect?.getTiming().duration) / 5;
    const edge = sheet.getBoundingClientRect().left;
    return {
      moving: edge > 0 && edge < innerWidth,
      visible: panel.isConnected && getComputedStyle(panel).visibility === "visible",
      selected: document.querySelector('[aria-label="섹션"] [aria-current="page"]')?.textContent,
      pivot: { x: center.x + center.width / 2, y: center.y + center.height / 2 },
    };
  });
  expect(fromSpaces).toMatchObject({ moving: true, visible: true, selected: "작업 공간" });

  expect(await workspaceInert(page)).toBe(true);
  await expect.poll(() => drawnUnderSettings(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-settings-sheet]")).toHaveCount(0);
  await expect(spaces).toBeVisible();

  await page.getByRole("navigation", { name: "섹션" }).getByRole("button", { name: "에이전트", exact: true }).click();
  await expect(page.getByRole("heading", { name: "에이전트", level: 1 })).toBeVisible();
  const paletteButton = page.getByRole("button", { name: /^(Command palette|명령 팔레트)$/ }).first();
  const center = await paletteButton.evaluate((node) => {
    const box = node.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  });
  await paletteButton.click();
  const palette = page.getByRole("dialog", { name: "명령 팔레트" });
  await expect(palette).toBeVisible();
  await atRest(page);
  const pivot = await palette.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const [x, y] = getComputedStyle(node).transformOrigin.split(" ").map(Number.parseFloat);
    return { x: box.x + Number(x), y: box.y + Number(y) };
  });
  expect(pivot.x).toBeCloseTo(center.x, 0);
  expect(pivot.y).toBeCloseTo(center.y, 0);
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "에이전트", level: 1 })).toBeVisible();

  await page.setViewportSize(DESKTOP);
  const gear = page.getByRole("link", { name: /^설정/ }).first();
  const at = await gear.evaluate((node) => {
    const box = node.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  });
  await gear.click();
  const dialog = page.locator("[data-settings-dialog]");
  await expect(dialog).toBeVisible();
  await atRest(page);
  const dialogPivot = await dialog.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const [x, y] = getComputedStyle(node).transformOrigin.split(" ").map(Number.parseFloat);
    return { x: box.x + Number(x), y: box.y + Number(y) };
  });
  expect(dialogPivot.x).toBeCloseTo(at.x, 0);
  expect(dialogPivot.y).toBeCloseTo(at.y, 0);
  await expect(dialog.getByRole("heading", { name: "이 기기", level: 2 })).toBeVisible();
  verifyClean();
});

for (const viewport of [DESKTOP, PHONE.viewport] as const) {
  for (const order of ["Chromium", "WebKit"] as const) {
    test(`#3789 (${order}, ${viewport.width}px): a period after 요 commits 요. and the next syllable is 가, never 요가`, async ({
      page,
    }) => {
      const verifyClean = await setupCleanPage(page);
      const imeName = `ime-${order.toLowerCase()}-${viewport.width}`;
      const imeAddr = startIdleShell("host", imeName);
      activeShells.push({ core: "host", address: imeAddr });
      await page.setViewportSize(viewport);
      await page.goto("/");
      await agentRow(page, imeName, false).click({ timeout: 20_000 });
      const terminal = page.locator(`[data-terminal="${imeAddr}"]`);
      await expect(terminal).toContainText("$", { timeout: 20_000 });
      await terminal.getByRole("textbox").focus();
      await page.keyboard.type("IFS= read -r l; printf '%s' \"$l\" | od -An -tx1 | tr -d ' \\n'; echo :end\r");
      const steps: RecordedStep[] = [
        ...afterPeriodSteps(order),
        { kind: "keydown", key: "ㄱ", code: "KeyR", keyCode: 229, composing: false },
        { kind: "compositionstart" },
        { kind: "compositionupdate", data: "ㄱ" },
        { kind: "edit", inputType: "insertCompositionText", data: "ㄱ", composing: true, from: 0, to: 0 },
        { kind: "edit", inputType: "insertText", data: "요", composing: true, from: 0, to: 1 },
        { kind: "keyup", key: "ㄱ", code: "KeyR", keyCode: 82, composing: true },
        { kind: "keydown", key: "ㅏ", code: "KeyK", keyCode: 229, composing: true },
        { kind: "compositionupdate", data: "가" },
        { kind: "edit", inputType: "insertCompositionText", data: "가", composing: true, from: 0, to: 1 },
        { kind: "compositionend", data: "가" },
        { kind: "keyup", key: "ㅏ", code: "KeyK", keyCode: 75, composing: false },
      ];
      await replay(terminal.getByRole("textbox"), steps);
      await page.keyboard.press("Enter");
      const result = terminal.locator(".term-row").filter({ hasText: /^[a-f0-9]+:end/ });
      await expect(result).toBeAttached({ timeout: 10_000 });
      const decoded = Buffer.from((await result.innerText()).split(":").shift() ?? "", "hex").toString("utf8");
      expect(decoded).toBe("반가워요.가");
      expect(decoded).not.toBe("반가워요.요가");
      verifyClean();
    });
  }
}

test("fault: a layout document whose spaces are not a list draws no DashboardPane at all, and the page reports no error", async ({
  page,
}) => {
  test.skip(!FAULT_MODE, "run with E2E_FAULT_TEST=1");
  const verifyClean = await setupCleanPage(page);
  setCoreDoc(LAYOUT_DOC, { spaces: "CORRUPTED-SNAPSHOT" });
  await page.setViewportSize(DESKTOP);
  await page.goto("/");
  // The snapshot is unusable, so the pane is absent rather than half drawn: the empty shell still paints, at once.
  await expect(dashboard(page)).toHaveCount(0, { timeout: 5_000 });
  await expect(page.locator("html[data-ready]")).toHaveCount(1, { timeout: 20_000 });
  verifyClean();
});

test("fault: a DashboardPane whose Korean catalog lacks a key renders the English fallback and reports nothing", async ({
  page,
}) => {
  test.skip(!FAULT_MODE, "run with E2E_FAULT_TEST=1");
  const verifyClean = await setupCleanPage(page);
  seedDashboardLayout();
  await page.addInitScript(() => {
    localStorage.setItem("doriface.locale", "ko");
  });
  await page.setViewportSize(DESKTOP);
  await page.goto("/");
  const dash = dashboard(page);
  await expect(dash).toBeVisible({ timeout: 20_000 });
  // A half-translated catalog must still name the pane and its field in Korean, never blank or hang the render.
  await expect(dash.getByRole("heading", { name: "대시보드" })).toBeVisible();
  await expect(dash.getByRole("searchbox", { name: "대시보드 필터" })).toBeVisible();
  verifyClean();
});
