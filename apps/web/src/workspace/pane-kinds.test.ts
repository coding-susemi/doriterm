import { resetLocaleStore } from "@doriface/i18n";
import type { HcConnection } from "@doriface/client";
import { PANEL_MODS } from "@doriface/protocol/panels";
import { afterEach, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { setWebLocalePreference } from "../i18n/index.ts";
import { PANE_KINDS, paneKindOf, type PanelActions } from "./pane-kinds.tsx";
import { phoneSectionView } from "./phone-pane-screen.tsx";
import { samePanelTarget } from "./layout-model.ts";
import { layout as baseLayout, noop, tab as baseTab } from "./shell-actions.fixture.ts";

afterEach(() => {
  resetLocaleStore();
});

test("a doriterm.files block with a folder is drawn as Files, titled by its folder; without one it is unknown (#3394)", () => {
  const kind = paneKindOf(PANEL_MODS.files, { folder: "/w/api" });
  expect(kind.id).toBe("files");
  expect(kind.title(PANEL_MODS.files, { folder: "/w/api/" })).toBe("api");
  expect(paneKindOf(PANEL_MODS.files, null).id).toBe("unknown");
  expect(paneKindOf(PANEL_MODS.files, { folder: 3 }).id).toBe("unknown");
});

test("Files of two folders are two targets; the same folder on the same machine is one", () => {
  expect(samePanelTarget({ folder: "/w/a" }, { folder: "/w/a" })).toBe(true);
  expect(samePanelTarget({ folder: "/w/a" }, { folder: "/w/b" })).toBe(false);
  expect(samePanelTarget({ folder: "/w/a", on: "box" }, { folder: "/w/a" })).toBe(false);
});

test("each dashboard binding field distinguishes targets, including empty on versus absent", () => {
  const mod = PANEL_MODS.dashboard;
  const a = { v: 1, sourceCoreId: "core", sourceId: "source", sessionId: "A" };
  expect(samePanelTarget(a, { ...a }, mod)).toBe(true);
  for (const different of [
    { sourceCoreId: "other-core" },
    { sourceId: "other-source" },
    { sessionId: "B" },
    { on: "" },
    { on: "box" },
  ]) {
    expect(samePanelTarget(a, { ...a, ...different }, mod)).toBe(false);
  }
  expect(samePanelTarget({ ...a, on: "" }, { ...a, on: "" }, mod)).toBe(true);
  expect(samePanelTarget(a, { ...a, sessionId: "B" }, PANEL_MODS.files)).toBe(true);
});

const noopActions: PanelActions = {
  closePanel: () => {},
  setPanelProps: () => {},
  show: () => {},
  showBeside: () => {},
  spaceOf: () => undefined,
  placeOf: () => undefined,
  editLayout: () => Promise.resolve(false),
  openPanel: () => Promise.resolve(false),
  answerGrant: () => {},
  takeBack: () => {},
};

test("doriterm.dashboard is registered before unknown, renders DashboardPane with localized title, and falls back to unknown when malformed", () => {
  const dashboardIndex = PANE_KINDS.findIndex((kind) => kind.id === "dashboard");
  const unknownIndex = PANE_KINDS.findIndex((kind) => kind.id === "unknown");
  expect(dashboardIndex).toBeGreaterThanOrEqual(0);
  expect(dashboardIndex).toBeLessThan(unknownIndex);

  const validProps = { v: 1, sourceCoreId: "core-1", sourceId: "omo", sessionId: "ses-1" };
  const kind = paneKindOf(PANEL_MODS.dashboard, validProps);
  expect(kind.id).toBe("dashboard");

  setWebLocalePreference("en");
  expect(kind.title(PANEL_MODS.dashboard, validProps)).toBe("Dashboard");
  setWebLocalePreference("ko");
  expect(kind.title(PANEL_MODS.dashboard, validProps)).toBe("대시보드");

  const markup = renderToStaticMarkup(
    kind.body({
      connection: {} as HcConnection,
      machine: "box",
      tab: "tb-1",
      pane: "p-1",
      mod: PANEL_MODS.dashboard,
      props: { ...validProps, on: "" },
      shown: true,
      titled: false,
      actions: noopActions,
      sends: { typeWhenShown: () => {} },
      grant: null,
    }),
  );
  expect(markup).toContain("data-dashboard-pane");
  expect(markup).not.toContain("ses-1");
  expect(markup).not.toContain("세션:");
  expect(markup).not.toContain("터미널 포커스");
  expect(markup).not.toContain("터미널 열기");
  expect(markup).not.toContain('type="search"');

  expect(paneKindOf(PANEL_MODS.dashboard, null).id).toBe("unknown");
  expect(paneKindOf(PANEL_MODS.dashboard, { v: 1, sourceCoreId: "core-1", sourceId: "omo" }).id).toBe("unknown");
});

test("phoneSectionView wires dashboard with source picker and localized empty fallback", () => {
  const stubConn = {
    call: () => Promise.resolve({ templates: [] }),
    hello: { core: { id: "c1", name: "studio" } },
  } as unknown as HcConnection;

  setWebLocalePreference("en");

  const bindingA = { v: 1, sourceCoreId: "c1", sourceId: "omo-1", sessionId: "ses-1" } as const;
  const bindingB = { v: 1, sourceCoreId: "c1", sourceId: "omo-2", sessionId: "ses-2" } as const;
  const livePhoneMarkup = renderToStaticMarkup(
    phoneSectionView({
      layout: {
        ...baseLayout,
        tabs: [{ ...baseTab, panes: [{ id: "p-dash", address: null, mod: PANEL_MODS.dashboard, props: bindingA }] }],
      },
      section: "dashboard",
      connection: stubConn,
      actions: noopActions,
      onBack: noop,
      dashboardSources: [{ binding: bindingA }, { binding: bindingB }],
    }),
  );
  expect(livePhoneMarkup).toContain('data-pane-kind="dashboard"');
  expect(livePhoneMarkup).toContain("data-dashboard-pane");
  expect(livePhoneMarkup).toContain("Dashboard source");
  expect(livePhoneMarkup).toContain("omo-1 · ses-1");
  expect(livePhoneMarkup).toContain("omo-2 · ses-2");

  setWebLocalePreference("ko");
  const emptyPhoneMarkup = renderToStaticMarkup(
    phoneSectionView({
      layout: baseLayout,
      section: "dashboard",
      connection: stubConn,
      actions: noopActions,
      onBack: noop,
    }),
  );
  expect(emptyPhoneMarkup).toContain('data-pane-kind="dashboard"');
  expect(emptyPhoneMarkup).toContain("연결된 대시보드 소스가 없습니다");
});
