import { afterEach, beforeEach, expect, test } from "bun:test";
import { HcRpcError, type JsonObject, type JsonValue } from "@doriface/protocol";
import { LayoutDoc, panesOf, tabsOf, terminalBlock } from "@doriface/protocol/layout";
import { PANEL_MODS, type DashboardStateV1 } from "@doriface/protocol/panels";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { buildTabs } from "./layout-model.ts";
import { terminal } from "./shell-actions.fixture.ts";
import { tabEntry } from "./tab-entry.ts";
import type { MachineLayout } from "./use-layout-docs.ts";
import { isOmoTerminal, resolveOmoDashboardBinding, useOmoDashboard } from "./use-omo-dashboard.ts";
import { usePanels, type PanelDeps } from "./use-panels.ts";

const { dashboard } = PANEL_MODS;
const makeBinding = (sessionId: string): DashboardStateV1 => ({
  v: 1,
  sourceCoreId: "core",
  sourceId: "omo",
  sessionId,
});

class TinyNode {
  childNodes: TinyNode[] = [];
  readonly nodeType: number;
  readonly tagName: string;
  readonly ownerDocument: TinyDoc;
  constructor(nodeType: number, tagName: string, ownerDocument: TinyDoc) {
    this.nodeType = nodeType;
    this.tagName = tagName;
    this.ownerDocument = ownerDocument;
  }
  appendChild(child: TinyNode) {
    this.childNodes.push(child);
    return child;
  }
  removeChild(child: TinyNode) {
    this.childNodes = this.childNodes.filter((c) => c !== child);
    return child;
  }
  addEventListener() {}
  removeEventListener() {}
}

class TinyDoc {
  readonly nodeType = 9;
  readonly defaultView = {
    addEventListener: () => {},
    removeEventListener: () => {},
    HTMLIFrameElement: () => {},
  };
  createElement(tag: string) {
    return new TinyNode(1, tag, this);
  }
  createTextNode() {
    return new TinyNode(3, "#text", this);
  }
  createComment() {
    return new TinyNode(8, "#comment", this);
  }
  addEventListener() {}
  removeEventListener() {}
}

let root: Root;

beforeEach(() => {
  const doc = new TinyDoc();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, document: doc, window: doc.defaultView });
  root = createRoot(doc.createElement("div") as unknown as Element);
});

afterEach(async () => {
  await act(async () => root.unmount());
  for (const key of ["IS_REACT_ACT_ENVIRONMENT", "document", "window"]) {
    Reflect.deleteProperty(globalThis, key);
  }
});

function HookProbe({
  panelDeps,
  onResult,
}: {
  readonly panelDeps: PanelDeps;
  readonly onResult: (actions: ReturnType<typeof usePanels>) => void;
}) {
  onResult(usePanels(panelDeps));
  return null;
}

function createPanelHarness(initial: JsonObject) {
  let value: JsonValue = initial;
  let version = 1;
  const focus: string[] = [];
  const doc = new LayoutDoc(
    {
      get: async () => ({ value, version }),
      set: async (_, next, at) => {
        if (at !== version) throw new HcRpcError({ code: -32000, message: "conflict", data: { kind: "conflict" } });
        value = next;
        return { version: ++version };
      },
    },
    null,
    () => undefined,
  );
  const panes = () => tabsOf(value as JsonObject).flatMap(({ root: tabRoot }) => panesOf(tabRoot));

  let latestActions: ReturnType<typeof usePanels> | undefined;
  let latestKey = "";
  const renderFor = async (focusedId?: string, activeId = "tab-1") => {
    const layout: MachineLayout = {
      machine: null,
      machineId: null,
      doc: value as JsonObject,
      loaded: true,
      readOnly: null,
      edit: (change) => doc.edit(change),
    };
    const tabs = buildTabs([layout], []);
    const active = tabs.find(({ id }) => id === activeId) ?? null;
    const focused = active?.panes.find(({ id }) => id === focusedId) ?? active?.panes[0] ?? null;
    const deps: PanelDeps = {
      active,
      focused,
      tabs,
      layoutOf: () => layout,
      show: (_key, pane) => {
        if (pane !== null) focus.push(pane);
      },
    };
    await act(async () => {
      root.render(
        createElement(HookProbe, {
          panelDeps: deps,
          onResult: (actions) => {
            latestActions = actions;
          },
        }),
      );
    });
    if (latestActions === undefined || active === null) throw new Error("expected panel actions");
    latestKey = active.key;
    return { actions: latestActions, key: latestKey, layout, tabs, active, focused };
  };
  return { doc, panes, focus, renderFor, tabsOfDoc: () => tabsOf(value as JsonObject) };
}

test("isOmoTerminal & resolveOmoDashboardBinding identify OmO/senpi sessions and ignore plain shells", () => {
  const plainShell = terminal("t1");
  expect(isOmoTerminal(plainShell)).toBe(false);

  const senpiTerm = { ...terminal("t2"), labels: { agent: "senpi", omo_session: "ses-live-9" } };
  expect(isOmoTerminal(senpiTerm)).toBe(true);

  const oscSenpi = { ...terminal("t3"), status: { state: "working", app: "senpi" } };
  expect(isOmoTerminal(oscSenpi)).toBe(true);

  const fakeLayout = {
    active: { machine: null },
    layoutOf: () => ({ coreId: "core-1" }),
  } as unknown as Parameters<typeof resolveOmoDashboardBinding>[1];

  expect(resolveOmoDashboardBinding(plainShell, fakeLayout)).toBeNull();
  expect(resolveOmoDashboardBinding(oscSenpi, fakeLayout)).toBeNull();
  expect(resolveOmoDashboardBinding(senpiTerm, fakeLayout)).toEqual({
    v: 1,
    sourceCoreId: "core-1",
    sourceId: "omo",
    sessionId: "ses-live-9",
  });
});

test("syncDashboardBeside auto-opens once beside OmO terminal without stealing focus and reuses across session/tab switches", async () => {
  const docWithTwoTabs: JsonObject = {
    spaces: [
      {
        id: "spc-1",
        tabs: [
          { id: "tab-1", root: { id: "r1", type: "row", children: [terminalBlock("p-term-1", "t1")] } },
          { id: "tab-2", root: { id: "r2", type: "row", children: [terminalBlock("p-term-2", "t2")] } },
        ],
      },
    ],
  };
  const h = createPanelHarness(docWithTwoTabs);
  await h.doc.refresh();

  const first = await h.renderFor("p-term-1", "tab-1");
  expect(
    await Promise.all([
      first.actions.syncDashboardBeside?.(makeBinding("ses-1")),
      first.actions.syncDashboardBeside?.(makeBinding("ses-1")),
    ]),
  ).toEqual([true, false]);
  expect(h.doc.state).toMatchObject({ phase: "ready", version: 2 });
  expect(h.focus).toEqual([]);
  await h.doc.refresh();
  expect(h.panes().filter((p) => p.mod === dashboard)).toHaveLength(1);
  expect(h.panes().find((p) => p.mod === dashboard)?.props).toEqual(makeBinding("ses-1"));

  const { active } = await h.renderFor("p-term-1", "tab-1");
  const renamed = { ...terminal("t1"), labels: { "herdr.name": "my lane" } };
  expect(tabEntry({ ...active, name: "old layout name" }, 0, new Map([["t1", renamed]])).title).toBe("my lane");

  const second = await h.renderFor("p-term-2", "tab-2");
  expect(await second.actions.syncDashboardBeside?.(makeBinding("ses-2"))).toBe(true);
  await h.doc.refresh();
  const allTabs = h.tabsOfDoc();
  const tab1Doc = allTabs.find((t) => t.id === "tab-1");
  expect(tab1Doc).toBeDefined();
  if (tab1Doc === undefined) throw new Error("expected tab-1");
  const tab1Panes = panesOf(tab1Doc.root);
  expect(tab1Panes.map((p) => ({ id: p.id, mod: p.mod, terminal: p.terminal }))).toEqual([
    { id: "p-term-1", mod: null, terminal: "t1" },
  ]);
  const tab2Doc = allTabs.find((t) => t.id === "tab-2");
  expect(tab2Doc).toBeDefined();
  if (tab2Doc === undefined) throw new Error("expected tab-2");
  const tab2Panes = panesOf(tab2Doc.root);
  expect(tab2Panes.filter((p) => p.mod === dashboard)).toHaveLength(1);
  expect(tab2Panes.find((p) => p.mod === dashboard)?.props).toEqual(makeBinding("ses-2"));
});

test("explicit closePanel suppresses re-auto-open for that session only, and manual openPanel clears suppression", async () => {
  const doc: JsonObject = {
    spaces: [
      {
        id: "spc-1",
        tabs: [{ id: "tab-1", root: { id: "r1", type: "row", children: [terminalBlock("p-term-1", "t1")] } }],
      },
    ],
  };
  const h = createPanelHarness(doc);
  await h.doc.refresh();

  const p1 = await h.renderFor("p-term-1", "tab-1");
  expect(await p1.actions.syncDashboardBeside?.(makeBinding("ses-A"))).toBe(true);
  await h.doc.refresh();
  const dashPane = h.panes().find((p) => p.mod === dashboard);
  expect(dashPane).toBeDefined();

  const p2 = await h.renderFor("p-term-1", "tab-1");
  if (dashPane === undefined) throw new Error("expected dashPane");
  expect(await p2.actions.closePanel(p2.key, dashPane.id)).toBe(true);
  await h.doc.refresh();
  expect(h.panes().filter((p) => p.mod === dashboard)).toHaveLength(0);

  const p3 = await h.renderFor("p-term-1", "tab-1");
  expect(await p3.actions.syncDashboardBeside?.(makeBinding("ses-A"))).toBe(false);
  await h.doc.refresh();
  expect(h.panes().filter((p) => p.mod === dashboard)).toHaveLength(0);

  expect(await p3.actions.syncDashboardBeside?.(makeBinding("ses-B"))).toBe(true);
  await h.doc.refresh();
  expect(
    h
      .panes()
      .filter((p) => p.mod === dashboard)
      .map((p) => p.props),
  ).toEqual([makeBinding("ses-B")]);

  const p4 = await h.renderFor("p-term-1", "tab-1");
  const dashB = h.panes().find((p) => p.mod === dashboard);
  expect(dashB).toBeDefined();
  if (dashB === undefined) throw new Error("expected dashB");
  expect(await p4.actions.closePanel(p4.key, dashB.id)).toBe(true);
  await h.doc.refresh();

  const p5 = await h.renderFor("p-term-1", "tab-1");
  expect(await p5.actions.openPanel(dashboard, "Dashboard", makeBinding("ses-A"), { beside: true })).toBe(true);
  await h.doc.refresh();
  expect(
    h
      .panes()
      .filter((p) => p.mod === dashboard)
      .map((p) => p.props),
  ).toEqual([makeBinding("ses-A")]);
});

function OmoHookProbe({
  layout,
  terminals,
}: {
  readonly layout: Parameters<typeof useOmoDashboard>[0];
  readonly terminals: Parameters<typeof useOmoDashboard>[1];
}) {
  useOmoDashboard(layout, terminals);
  return null;
}

test("useOmoDashboard triggers syncDashboardBeside only when a live OmO terminal is focused and restored", async () => {
  const synced: DashboardStateV1[] = [];
  const makeLayout = (opts: {
    readonly restored: boolean;
    readonly mod: string | null;
    readonly address: string | null;
    readonly paneId: string;
  }): Parameters<typeof useOmoDashboard>[0] =>
    ({
      restored: opts.restored,
      active: { key: "local:tab-1", machine: null },
      focused: { id: opts.paneId, mod: opts.mod, address: opts.address },
      layoutOf: () => ({ coreId: "core-1" }),
      syncDashboardBeside: async (binding: DashboardStateV1) => {
        synced.push(binding);
        return true;
      },
    }) as unknown as Parameters<typeof useOmoDashboard>[0];

  const starting = { ...terminal("t2"), status: { app: "senpi", state: "working" } };
  const terms = [
    terminal("t1"),
    { ...terminal("t2"), labels: { agent: "senpi", omo_session: "ses-hook-1" } },
    { ...terminal("t3"), labels: { agent: "senpi", omo_session: "ses-hook-2" } },
  ];

  // Not restored yet -> does not fire.
  await act(async () => {
    root.render(
      createElement(OmoHookProbe, {
        layout: makeLayout({ restored: false, mod: null, address: "t2", paneId: "p2" }),
        terminals: terms,
      }),
    );
  });
  expect(synced).toEqual([]);

  // Plain terminal focused -> does not fire.
  await act(async () => {
    root.render(
      createElement(OmoHookProbe, {
        layout: makeLayout({ restored: true, mod: null, address: "t1", paneId: "p1" }),
        terminals: terms,
      }),
    );
  });
  expect(synced).toEqual([]);

  // OSC status precedes the stable session label; never persist a placeholder binding.
  await act(async () => {
    root.render(
      createElement(OmoHookProbe, {
        layout: makeLayout({ restored: true, mod: null, address: "t2", paneId: "p2" }),
        terminals: [starting],
      }),
    );
  });
  expect(synced).toEqual([]);

  // OmO terminal t2 focused -> opens/syncs ses-hook-1.
  await act(async () => {
    root.render(
      createElement(OmoHookProbe, {
        layout: makeLayout({ restored: true, mod: null, address: "t2", paneId: "p2" }),
        terminals: terms,
      }),
    );
  });
  expect(synced).toEqual([{ v: 1, sourceCoreId: "core-1", sourceId: "omo", sessionId: "ses-hook-1" }]);

  // Dashboard pane itself focused -> no extra sync.
  await act(async () => {
    root.render(
      createElement(OmoHookProbe, {
        layout: makeLayout({ restored: true, mod: dashboard, address: null, paneId: "p-dash" }),
        terminals: terms,
      }),
    );
  });
  expect(synced).toHaveLength(1);

  // Switch focus to OmO terminal t3 -> syncs ses-hook-2.
  await act(async () => {
    root.render(
      createElement(OmoHookProbe, {
        layout: makeLayout({ restored: true, mod: null, address: "t3", paneId: "p3" }),
        terminals: terms,
      }),
    );
  });
  expect(synced).toEqual([
    { v: 1, sourceCoreId: "core-1", sourceId: "omo", sessionId: "ses-hook-1" },
    { v: 1, sourceCoreId: "core-1", sourceId: "omo", sessionId: "ses-hook-2" },
  ]);
});
