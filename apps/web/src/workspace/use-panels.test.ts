import { expect, test } from "bun:test";
import { HcRpcError, type JsonObject, type JsonValue } from "@doriface/protocol";
import { LayoutDoc, modBlock, panesOf, remoteTerminalBlock, tabsOf, terminalBlock } from "@doriface/protocol/layout";
import { PANEL_MODS } from "@doriface/protocol/panels";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { buildTabs } from "./layout-model.ts";
import type { MachineLayout } from "./use-layout-docs.ts";
import { usePanels, type PanelDeps } from "./use-panels.ts";

const { dashboard, files } = PANEL_MODS;
const binding = (sessionId: string) => ({ v: 1, sourceCoreId: "core", sourceId: "source", sessionId });
const dashboardA = modBlock("dashboard-a", dashboard, binding("A"));
const docWith = (...children: JsonObject[]): JsonObject => ({
  spaces: [{ id: "space", tabs: [{ id: "tab", root: { id: "root", type: "row", children } }] }],
});

const otherSpace = (block: JsonObject): JsonObject => ({
  id: "other-space",
  tabs: [{ id: "other-tab", root: { id: "other-root", type: "row", children: [block] } }],
});

function harness(initial: JsonObject) {
  let value: JsonValue = initial;
  let version = 1;
  let gate: (() => Promise<void>) | undefined;
  const writes: number[] = [];
  const focus: string[] = [];
  const selectedTabs: string[] = [];
  const doc = new LayoutDoc(
    {
      get: async () => ({ value, version }),
      set: async (_, next, at) => {
        writes.push(at);
        const hold = gate;
        gate = undefined;
        if (hold !== undefined) await hold();
        if (at !== version) throw new HcRpcError({ code: -32000, message: "conflict", data: { kind: "conflict" } });
        value = next;
        return { version: ++version };
      },
    },
    null,
    () => undefined,
  );
  const saved = () => tabsOf(value as JsonObject);
  const panes = () => saved().flatMap(({ root }) => panesOf(root));
  return {
    doc,
    writes,
    focus,
    selectedTabs,
    saved,
    panes,
    panel: (focusedId?: string, activeId = "tab", extra: readonly MachineLayout[] = []) => {
      const layout: MachineLayout = {
        machine: null,
        machineId: null,
        doc: value as JsonObject,
        loaded: true,
        readOnly: null,
        edit: (change) => doc.edit(change),
      };
      const tabs = buildTabs([layout, ...extra], []);
      const active = tabs.find(({ id }) => id === activeId) ?? null;
      const focused = active?.panes.find(({ id }) => id === focusedId) ?? active?.panes[0] ?? null;
      const deps: PanelDeps = {
        active,
        focused,
        tabs,
        layoutOf: () => layout,
        show: (key, pane) => {
          if (pane !== null) {
            selectedTabs.push(key);
            focus.push(pane);
          }
        },
      };
      const result: ReturnType<typeof usePanels>[] = [];
      function Probe() {
        result.push(usePanels(deps));
        return null;
      }
      renderToString(createElement(Probe));
      const actions = result[0];
      if (actions === undefined || active === null) throw new Error("expected a workspace tab");
      return { actions, key: active.key };
    },
    holdSet: () => {
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      gate = () => {
        entered.resolve();
        return release.promise;
      };
      return { entered: entered.promise, release: release.resolve };
    },
    remote: (next: JsonObject) => {
      value = next;
      version += 1;
    },
  };
}

test("opening dashboard A then B beside it makes two panes; re-opening A focuses the original pane", async () => {
  const ui = harness(docWith(terminalBlock("terminal", "t1")));
  await ui.doc.refresh();
  await ui.panel().actions.openPanel(dashboard, "A", binding("A"), { beside: true });
  const a = ui.focus.at(-1);
  expect(a).toBeDefined();
  await ui.panel(a).actions.openPanel(dashboard, "B", binding("B"), { beside: true });
  expect(
    ui
      .panes()
      .filter(({ mod }) => mod === dashboard)
      .map(({ props }) => props?.["sessionId"]),
  ).toEqual(["A", "B"]);
  const b = ui.focus.at(-1);
  expect(b).not.toBe(a);
  await ui.panel(b).actions.openPanel(dashboard, "A", binding("A"), { beside: true });
  expect(ui.focus.at(-1)).toBe(a);
  expect(ui.writes).toEqual([1, 2]);
});

test("closePanel CAS retry keeps the tab and terminal inserted while doc.set is held", async () => {
  const ui = harness(docWith(dashboardA));
  await ui.doc.refresh();
  const { actions, key } = ui.panel();
  const hold = ui.holdSet();
  const closing = actions.closePanel(key, "dashboard-a");
  await hold.entered;
  try {
    ui.remote(docWith(dashboardA, terminalBlock("terminal", "t1")));
  } finally {
    hold.release();
  }
  expect(await closing).toBe(true);
  expect(ui.writes).toEqual([1, 2]);
  expect(ui.saved().map(({ id }) => id)).toEqual(["tab"]);
  expect(ui.panes().map(({ id, terminal }) => [id, terminal])).toEqual([["terminal", "t1"]]);
});

for (const [mod, props] of [
  [dashboard, binding("B")],
  [files, { folder: "/new" }],
] as const) {
  test(`setPanelProps CAS retry cannot overwrite a pane that changed to ${mod} ${JSON.stringify(props)}`, async () => {
    const ui = harness(docWith(dashboardA));
    await ui.doc.refresh();
    const { actions, key } = ui.panel();
    const hold = ui.holdSet();
    const setting = actions.setPanelProps(key, "dashboard-a", { on: "" });
    await hold.entered;
    try {
      ui.remote(docWith(modBlock("dashboard-a", mod, props)));
    } finally {
      hold.release();
    }
    expect(await setting).toBe(false);
    expect(ui.writes).toEqual([1]);
    expect(ui.panes()).toEqual([{ id: "dashboard-a", mod, props, terminal: null }]);
  });
}

test("setPanelProps drops a destination binding claimed by another pane during doc.set", async () => {
  const ui = harness(docWith(dashboardA));
  await ui.doc.refresh();
  const { actions, key } = ui.panel();
  const destination = { ...binding("A"), on: "" };
  const hold = ui.holdSet();
  const setting = actions.setPanelProps(key, "dashboard-a", { on: "" });
  await hold.entered;
  try {
    ui.remote(docWith(dashboardA, modBlock("dashboard-b", dashboard, destination)));
  } finally {
    hold.release();
  }
  const saved = await setting;
  expect(ui.panes().map(({ id, props }) => [id, props])).toEqual([
    ["dashboard-a", binding("A")],
    ["dashboard-b", destination],
  ]);
  expect(saved).toBe(false);
  expect(ui.writes).toEqual([1]);

  const current = ui.panel();
  await current.actions.openPanel(dashboard, "A", destination, { beside: true });
  expect(ui.focus).toEqual(["dashboard-b"]);
  expect(await current.actions.closePanel(current.key, "dashboard-b")).toBe(true);
  expect(ui.panes().map(({ id }) => id)).toEqual(["dashboard-a"]);
});

test("opening Files beside a pane still retargets the existing Files viewer", async () => {
  const ui = harness(docWith(terminalBlock("terminal", "t1"), modBlock("files", files, { folder: "/old" })));
  await ui.doc.refresh();
  await ui.panel().actions.openPanel(files, "Files", { folder: "/new" }, { beside: true });
  expect(ui.panes().filter(({ mod }) => mod === files)).toEqual([
    { id: "files", mod: files, props: { folder: "/new" }, terminal: null },
  ]);
  expect(ui.focus).toEqual(["files"]);
});

test("setPanelProps drops a dashboard binding claimed in another space during doc.set", async () => {
  const initial = docWith(dashboardA);
  const ui = harness(initial);
  await ui.doc.refresh();
  const { actions, key } = ui.panel();
  const destination = { ...binding("A"), on: "" };
  const other = otherSpace(modBlock("dashboard-b", dashboard, destination));
  const hold = ui.holdSet();
  const setting = actions.setPanelProps(key, "dashboard-a", { on: "" });
  await hold.entered;
  try {
    ui.remote({ spaces: [...(initial["spaces"] as JsonObject[]), other] });
  } finally {
    hold.release();
  }
  const saved = await setting;
  expect(ui.panes().map(({ id, props }) => [id, props])).toEqual([
    ["dashboard-a", binding("A")],
    ["dashboard-b", destination],
  ]);
  expect(saved).toBe(false);
  expect(ui.writes).toEqual([1]);

  await ui.panel().actions.openPanel(dashboard, "A", destination);
  expect(ui.focus).toEqual(["dashboard-b"]);
  const current = ui.panel(undefined, "other-tab");
  expect(ui.selectedTabs).toEqual([current.key]);
  expect(await current.actions.closePanel(current.key, "dashboard-b")).toBe(true);
  expect(ui.panes().map(({ id }) => id)).toEqual(["dashboard-a"]);
});

test("openPanel beside reuses a dashboard inserted in another space during doc.set", async () => {
  const initial = docWith(terminalBlock("terminal", "t1"));
  const ui = harness(initial);
  await ui.doc.refresh();
  const hold = ui.holdSet();
  const opening = ui.panel().actions.openPanel(dashboard, "A", binding("A"), { beside: true });
  await hold.entered;
  const remote = { spaces: [...(initial["spaces"] as JsonObject[]), otherSpace(dashboardA)] };
  try {
    ui.remote(remote);
  } finally {
    hold.release();
  }
  const saved = await opening;
  expect(ui.saved().map(({ id, root }) => [id, panesOf(root).map(({ id: pane }) => pane)])).toEqual([
    ["tab", ["terminal"]],
    ["other-tab", ["dashboard-a"]],
  ]);
  expect(ui.panes().find(({ mod }) => mod === dashboard)?.props).toEqual(binding("A"));
  expect(ui.saved()).toEqual(tabsOf(remote));
  expect(saved).toBe(false);
  expect(ui.writes).toEqual([1]);
  expect(ui.focus).toEqual(["dashboard-a"]);
  expect(ui.selectedTabs).toEqual([ui.panel(undefined, "other-tab").key]);
});

test("setPanelProps updates the line of one of two Files viewers on the same folder", async () => {
  const ui = harness(
    docWith(
      modBlock("first", files, { folder: "/shared", line: 2 }),
      modBlock("second", files, { folder: "/shared", line: 12 }),
    ),
  );
  await ui.doc.refresh();
  const { actions, key } = ui.panel();
  const saved = await actions.setPanelProps(key, "first", { line: 7 });
  expect(ui.panes().map(({ props }) => props?.["line"])).toEqual([7, 12]);
  expect(saved).toBe(true);
});

test("setPanelProps persists the dashboard binding but not local device props", async () => {
  const ui = harness(docWith(dashboardA));
  await ui.doc.refresh();
  const { actions, key } = ui.panel();
  const ignored = await actions.setPanelProps(key, "dashboard-a", { follow: false });
  expect(ui.panes()[0]?.props).toEqual(binding("A"));
  expect(ignored).toBe(false);
  expect(ui.writes).toEqual([]);
  expect(
    await actions.setPanelProps(key, "dashboard-a", {
      on: "",
      follow: false,
      filter: "x",
      role: "x",
      scroll: 5,
      extra: true,
    }),
  ).toBe(true);
  expect(ui.panes()[0]?.props).toEqual({ ...binding("A"), on: "" });
});

for (const visible of [false, true]) {
  test(`opening Files beside does not overwrite a ${visible ? "changed" : "new"} viewer after a CAS conflict`, async () => {
    const terminal = terminalBlock("terminal", "t1");
    const ui = harness(
      visible ? docWith(terminal, modBlock("files", files, { folder: "/remote" })) : docWith(terminal),
    );
    await ui.doc.refresh();
    const { actions } = ui.panel();
    const hold = ui.holdSet();
    const opening = actions.openPanel(files, "Files", { folder: "/local" }, { beside: true });
    await hold.entered;
    const remote = { folder: "/remote", line: 77 };
    try {
      ui.remote(docWith(terminal, modBlock("files", files, remote)));
    } finally {
      hold.release();
    }
    const saved = await opening;
    expect(ui.panes().find(({ id }) => id === "files")?.props).toEqual(remote);
    if (visible) {
      expect(saved).toBe(false);
      expect(ui.writes).toEqual([1]);
      expect(ui.focus).toEqual([]);
    } else {
      expect(saved).toBe(true);
      expect(ui.writes).toEqual([1, 2]);
      const local = ui.panes().find(({ mod, props }) => mod === files && props?.["folder"] === "/local");
      expect(local?.props).toEqual({ folder: "/local" });
      expect(ui.focus).toHaveLength(1);
      expect(ui.focus[0]).toBe(local?.id);
    }
  });
}

for (const beside of [false, true]) {
  test(`openPanel (beside=${beside}) reuses a matching dashboard saved by another device during doc.set`, async () => {
    const terminal = terminalBlock("terminal", "t1");
    const ui = harness(docWith(terminal));
    await ui.doc.refresh();
    const { actions } = ui.panel();
    const hold = ui.holdSet();
    const opening = actions.openPanel(dashboard, "A", binding("A"), { beside });
    await hold.entered;
    try {
      ui.remote(docWith(terminal, dashboardA));
    } finally {
      hold.release();
    }
    expect(await opening).toBe(false);
    expect(ui.writes).toEqual([1]);
    expect(ui.panes().map(({ id }) => id)).toEqual(["terminal", "dashboard-a"]);
    expect(ui.focus).toEqual(["dashboard-a"]);
  });

  test(`a stale openPanel (beside=${beside}) does not recreate a manually closed dashboard`, async () => {
    const terminal = terminalBlock("terminal", "t1");
    const ui = harness(docWith(terminal, dashboardA));
    await ui.doc.refresh();
    const { actions } = ui.panel();
    ui.remote(docWith(terminal));
    await ui.doc.refresh();
    expect(await actions.openPanel(dashboard, "A", binding("A"), { beside })).toBe(false);
    expect(ui.panes().map(({ id }) => id)).toEqual(["terminal"]);
    expect(ui.writes).toEqual([]);
    expect(ui.focus).toEqual([]);
  });
}

test("openBeside anchored on a #3695 borrowed pane preserves concurrent borrowed-pane drag and unknown props on CAS retry", async () => {
  const borrowed = remoteTerminalBlock("borrowed-1", { machine: "core-box", terminal: "t3" });
  const unknownSibling = modBlock("unknown-1", "custom.future", { keep: true, nested: [1, 2] });
  const concurrentBorrowed = remoteTerminalBlock("borrowed-2", { machine: "core-box", terminal: "t9" });
  const boxLayout: MachineLayout = {
    machine: "box",
    machineId: "m-box",
    coreId: "core-box",
    doc: null,
    loaded: true,
    readOnly: null,
    edit: async () => false,
  };
  const ui = harness(docWith(borrowed, unknownSibling));
  await ui.doc.refresh();
  const { actions } = ui.panel("borrowed-1", "tab", [boxLayout]);
  const hold = ui.holdSet();
  const opening = actions.openPanel(
    dashboard,
    "Dashboard",
    { ...binding("A"), follow: true, scroll: 42 },
    { beside: true },
  );
  await hold.entered;
  try {
    ui.remote(docWith(borrowed, unknownSibling, concurrentBorrowed));
  } finally {
    hold.release();
  }
  expect(await opening).toBe(true);
  expect(ui.writes).toEqual([1, 2]);
  const savedPanes = ui.panes();
  expect(savedPanes.find(({ id }) => id === "borrowed-1")?.props).toEqual({ machine: "core-box", terminal: "t3" });
  expect(savedPanes.find(({ id }) => id === "borrowed-2")?.props).toEqual({ machine: "core-box", terminal: "t9" });
  expect(savedPanes.find(({ id }) => id === "unknown-1")?.props).toEqual({ keep: true, nested: [1, 2] });
  expect(savedPanes.find(({ mod }) => mod === dashboard)?.props).toEqual(binding("A"));
});

test("openPanel and setPanelProps reject malformed DashboardStateV1 and never hijack another sessionId", async () => {
  const ui = harness(docWith(dashboardA));
  await ui.doc.refresh();
  const { actions, key } = ui.panel();

  expect(await actions.openPanel(dashboard, "Bad", { v: 1, sourceCoreId: "core", sourceId: "source" })).toBe(false);
  expect(await actions.openPanel(dashboard, "V2", { ...binding("B"), v: 2 })).toBe(false);
  expect(await actions.setPanelProps(key, "dashboard-a", { sessionId: "" })).toBe(false);
  expect(ui.writes).toEqual([]);

  expect(await actions.openPanel(dashboard, "B", { ...binding("B"), extraNoise: "drop-me" })).toBe(true);
  const dashboards = ui.panes().filter(({ mod }) => mod === dashboard);
  expect(dashboards).toHaveLength(2);
  expect(dashboards.map((pane) => pane.props)).toEqual([binding("A"), binding("B")]);
});

test("manual closePanel removes dashboard while keeping unknown blocks untouched, and pre-close openPanel cannot resurrect on reconnect", async () => {
  const unknownSibling = modBlock("unknown-1", "vendor.unknown", { custom: "keep-me", nested: [1, 2] });
  const ui = harness(docWith(unknownSibling, dashboardA));
  await ui.doc.refresh();
  const panel = ui.panel();
  expect(await panel.actions.closePanel(panel.key, "dashboard-a")).toBe(true);
  await ui.doc.refresh();
  expect(ui.panes()).toEqual([
    { id: "unknown-1", mod: "vendor.unknown", props: { custom: "keep-me", nested: [1, 2] }, terminal: null },
  ]);

  const uiReconnect = harness(docWith(unknownSibling, modBlock("dash-b", dashboard, binding("B"))));
  await uiReconnect.doc.refresh();
  const shared = uiReconnect.panel();
  const preCloseOpen = shared.actions.openPanel(dashboard, "B", binding("B"), { beside: true });
  expect(await shared.actions.closePanel(shared.key, "dash-b")).toBe(true);
  expect(await preCloseOpen).toBe(false);
  await uiReconnect.doc.refresh();
  expect(uiReconnect.panes()).toEqual([
    { id: "unknown-1", mod: "vendor.unknown", props: { custom: "keep-me", nested: [1, 2] }, terminal: null },
  ]);
});
