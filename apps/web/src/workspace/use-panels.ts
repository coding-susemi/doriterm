import type { JsonObject } from "@doriface/protocol";
import {
  addTab,
  childrenOf,
  docSpaces,
  editTab,
  freshId,
  isContainer,
  modBlock,
  panesOf,
  removePane,
  removeTab,
  tabsOf,
  type Node,
  type PaneRef,
} from "@doriface/protocol/layout";
import {
  type BrowserEndpoint,
  type DashboardStateV1,
  paneAddress,
  PANEL_MODS,
  readDashboardState,
  readUiDoc,
  type UiDoc,
  withEndpoint,
  withHold,
} from "@doriface/protocol/panels";
import { useCallback, useRef } from "react";
import { BROWSER_MOD } from "../browser/browser-kind.ts";
import { tabKey } from "../layout/view.ts";
import { type TelemetryFeature, trackFeatureUsed } from "../telemetry/track.ts";
import { VIEWER_MODS } from "../viewer/viewer-kind.ts";
import { shownIn } from "./adoption.ts";
import { omoSessionKey, syncDashboardDocEdit } from "./dashboard-sync.ts";
import { localOf, type LayoutPane, type LayoutTab } from "./layout-model.ts";
import {
  besideWrite,
  dashboardSelection,
  persistedProps,
  propsWrite,
  sameProps,
  sameTarget,
  stillThere,
  targetMatches,
} from "./panel-writes.ts";
import { transientSplitWrite, written, type PaneAt } from "./pane-writes.ts";
import type { MachineLayout } from "./use-layout-docs.ts";

export interface PanelDeps {
  readonly active: LayoutTab | null;
  readonly tabs: readonly LayoutTab[];
  readonly layoutOf: (machine: string | null) => MachineLayout | undefined;
  readonly show: (key: string, pane: string | null, select?: boolean) => void;
  /** The focused pane of the active tab, the one a panel opened `beside` splits. */
  readonly focused: LayoutPane | null;
}

/**
 * Where a panel opens: its own tab (the default), or beside the focused pane of the active tab (design, flow 2). Beside,
 * a pane of the same kind in that tab is reused (#3195), except dashboards, which are reused by binding across the document.
 */
export interface OpenPanelOptions {
  readonly beside?: boolean;
}

/** Panels of this machine's layout (Devices, viewers, browser): panes that show something other than a terminal (#3091). */
export interface Panels {
  /**
   * Shows the panel `mod` with these props: its tab when the document has one for the same target, else a new tab
   * named `name` at the end of this machine's space in view, else at the end of its first space.
   */
  readonly openPanel: (mod: string, name: string, props?: JsonObject, options?: OpenPanelOptions) => Promise<unknown>;
  /** Takes a panel pane (no program runs in it) out of its tab; the tab goes with it when it was the tab's only pane. */
  readonly closePanel: (key: string, pane: string) => Promise<unknown>;
  /** Merges `props` into a panel's `content.props`, keeping every other key of the block as another client wrote it. */
  readonly setPanelProps: (key: string, pane: string, props: JsonObject) => Promise<unknown>;
  /** Writes where this app listens into an agent's grant on a browser pane, while the grant still has `grantKey` (#3207). */
  readonly answerGrant: (key: string, pane: string, grantKey: string, endpoint: BrowserEndpoint) => Promise<unknown>;
  /** Removes the agent's hold on a pane: the person took it back. */
  readonly takeBack: (key: string, pane: string) => Promise<unknown>;
  readonly syncDashboardBeside?: (binding: DashboardStateV1) => Promise<unknown>;
}

/** The panes whose opening counts as a feature put to use (`omo.feature`): the browser and the file viewers. */
const PANE_FEATURES = new Map<string, TelemetryFeature>([
  [BROWSER_MOD, "browser_pane"],
  ...Object.values(VIEWER_MODS).map((mod): [string, TelemetryFeature] => [mod, "file_viewer"]),
]);

/** An unrecognized block or subtree also counts as a sibling; don't drop it with the tab. */
function onlyPane(root: Node): boolean {
  if (!isContainer(root)) return true;
  const children = childrenOf(root);
  const child = children.length === 1 ? children[0] : undefined;
  return child !== undefined && onlyPane(child);
}

function dashboardBindingKey(props: JsonObject | undefined): string | null {
  const state = readDashboardState(props);
  if (state === null) return null;
  return `${state.sourceCoreId}\0${state.sourceId}\0${state.sessionId}\0${state.on ?? ""}`;
}

export function usePanels({ active, tabs, layoutOf, show, focused }: PanelDeps): Panels {
  const dashboardCloseEpochs = useRef(new Map<string, number>());
  const closedOmoSessions = useRef(new Set<string>());
  const openBeside = useCallback(
    (mod: string, props: JsonObject | undefined): Promise<unknown> | null => {
      if (active === null || focused === null) return null;
      const layout = layoutOf(active.machine);
      if (layout === undefined || layout.readOnly !== null) return null;
      const dashboard = mod === PANEL_MODS.dashboard;
      const bindingKey = dashboard ? dashboardBindingKey(props) : null;
      const openEpoch = bindingKey === null ? 0 : (dashboardCloseEpochs.current.get(bindingKey) ?? 0);
      const expectedTab = dashboard
        ? tabs.find((tab) => tab.machine === active.machine && tab.panes.some((pane) => sameTarget(mod, props, pane)))
        : active;
      const expected = expectedTab?.panes.find((pane) => (dashboard ? sameTarget(mod, props, pane) : pane.mod === mod));
      const paneId = freshId("p");
      const container = freshId("s");
      const copy = active.transient ? written(active) : null;
      const space = { id: freshId("spc"), folder: "" };
      const source = localOf(focused.address ?? "");
      let adopted: PaneAt | null = copy === null ? null : shownIn(layout.doc, source);
      const selection: { at: PaneAt | null } = { at: null };
      return layout
        .edit((doc) => {
          selection.at = null;
          if (bindingKey !== null && (dashboardCloseEpochs.current.get(bindingKey) ?? 0) !== openEpoch) {
            return null;
          }
          const matches = targetMatches(doc, mod, props);
          if (dashboard && (matches.length > 0 || expected !== undefined)) {
            selection.at = dashboardSelection(matches, expectedTab, expected);
            return null;
          }
          if (copy !== null && adopted === null) {
            adopted = shownIn(doc, source);
            if (adopted === null) {
              if (matches.length > 0) return null;
              const split = { axis: "row" as const, block: modBlock(paneId, mod, props), container };
              const write = transientSplitWrite(doc, source, "", copy, split, space);
              if (write.doc !== null) selection.at = { tab: copy.id, pane: paneId };
              return write.doc;
            }
          }
          const tab = adopted?.tab ?? active.id;
          const anchor = { ...focused, id: adopted?.pane ?? focused.id };
          return doc === null
            ? null
            : editTab(doc, tab, (root) => {
                const live = stillThere(panesOf(root), anchor);
                return live === undefined
                  ? null
                  : besideWrite(root, live, expected, mod, props, paneId, container, matches.length > 0, (pane) => {
                      selection.at = { tab, pane };
                    });
              });
        })
        .then((placed) => {
          if (selection.at !== null) show(tabKey(layout.machineId, selection.at.tab), selection.at.pane);
          return placed;
        });
    },
    [active, focused, layoutOf, show, tabs],
  );

  const openPanel = useCallback(
    (mod: string, name: string, requestedProps?: JsonObject, options?: OpenPanelOptions): Promise<unknown> => {
      const feature = PANE_FEATURES.get(mod);
      if (feature !== undefined) trackFeatureUsed(feature);
      const props = requestedProps === undefined ? undefined : persistedProps(mod, requestedProps);
      const dashboardState = mod === PANEL_MODS.dashboard ? readDashboardState(props) : null;
      if (mod === PANEL_MODS.dashboard && dashboardState === null) return Promise.resolve(false);
      if (dashboardState !== null) closedOmoSessions.current.delete(omoSessionKey(dashboardState));
      if (options?.beside === true) {
        const opened = openBeside(mod, props);
        if (opened !== null) return opened;
      }
      const same = (each: LayoutPane): boolean => sameTarget(mod, props, each);
      const found = tabs.find((tab) => tab.machine === null && tab.panes.some(same));
      const pane = found?.panes.find(same);
      const layout = layoutOf(null);
      if (layout === undefined || layout.readOnly !== null) {
        if (found !== undefined && pane !== undefined) show(found.key, pane.id);
        return Promise.resolve(false);
      }
      const id = freshId("tb");
      const paneId = freshId("p");
      const bindingKey = mod === PANEL_MODS.dashboard ? dashboardBindingKey(props) : null;
      const openEpoch = bindingKey === null ? 0 : (dashboardCloseEpochs.current.get(bindingKey) ?? 0);
      const tab: JsonObject = {
        id,
        name,
        root: { children: [modBlock(paneId, mod, props)], id: freshId("s"), type: "row" },
      };
      const near = active !== null && !active.transient && active.machine === null ? active : null;
      const spaceId = freshId("spc");
      const selection: { at: PaneAt | null } = { at: null };
      return layout
        .edit((doc) => {
          selection.at = null;
          if (bindingKey !== null && (dashboardCloseEpochs.current.get(bindingKey) ?? 0) !== openEpoch) {
            return null;
          }
          const live = doc === null ? [] : tabsOf(doc);
          const matches = targetMatches(doc, mod, props);
          if (matches.length !== 0) {
            if (mod === PANEL_MODS.dashboard) {
              selection.at = dashboardSelection(matches, found, pane);
            } else if (pane !== undefined) {
              const match = matches.find(
                (entry) =>
                  entry.tab === found?.id && entry.candidate.id === pane.id && sameProps(entry.candidate, pane),
              );
              if (match !== undefined) selection.at = { tab: match.tab, pane: match.candidate.id };
            }
            return null;
          }
          // A pane we meant to select was closed or repurposed before the edit ran. Don't recreate it.
          if (pane !== undefined) return null;
          const first = doc === null ? undefined : docSpaces(doc)[0];
          const home = live.find((candidate) => candidate.id === near?.id);
          selection.at = { tab: id, pane: paneId };
          return addTab(doc, { id: home?.space ?? first?.id ?? spaceId, folder: first?.folder ?? "" }, tab);
        })
        .then((placed) => {
          if (selection.at !== null) show(tabKey(layout.machineId, selection.at.tab), selection.at.pane);
          return placed;
        });
    },
    [active, layoutOf, openBeside, show, tabs],
  );

  const editPanelTab = useCallback(
    (
      key: string,
      pane: string,
      edit: (doc: JsonObject, tab: string, root: Node, live: PaneRef) => JsonObject | null,
    ): Promise<unknown> => {
      const tab = tabs.find((each) => each.key === key);
      const layout = tab === undefined ? undefined : layoutOf(tab.machine);
      const expected = tab?.panes.find(({ id }) => id === pane);
      if (tab === undefined || expected?.mod == null || layout === undefined || layout.readOnly !== null)
        return Promise.resolve(false);
      return layout.edit((doc) => {
        if (doc === null) return null;
        const root = tabsOf(doc).find(({ id }) => id === tab.id)?.root;
        if (root === undefined) return null;
        const live = stillThere(panesOf(root), expected);
        return live === undefined ? null : edit(doc, tab.id, root, live);
      });
    },
    [layoutOf, tabs],
  );

  const closePanel = useCallback(
    (key: string, pane: string): Promise<unknown> => {
      const targetTab = tabs.find((each) => each.key === key);
      const targetPane = targetTab?.panes.find((each) => each.id === pane);
      const dashboardState = targetPane?.mod === PANEL_MODS.dashboard ? readDashboardState(targetPane.props) : null;
      const bindingKey =
        targetPane?.mod === PANEL_MODS.dashboard ? dashboardBindingKey(targetPane.props ?? undefined) : null;
      if (bindingKey !== null) {
        dashboardCloseEpochs.current.set(bindingKey, (dashboardCloseEpochs.current.get(bindingKey) ?? 0) + 1);
      }
      if (dashboardState !== null) {
        closedOmoSessions.current.add(omoSessionKey(dashboardState));
      }
      return editPanelTab(key, pane, (doc, tab, root) =>
        onlyPane(root) ? removeTab(doc, tab) : editTab(doc, tab, (live) => removePane(live, pane)),
      );
    },
    [editPanelTab, tabs],
  );

  const setPanelProps = useCallback(
    (key: string, pane: string, props: JsonObject): Promise<unknown> =>
      editPanelTab(key, pane, (doc, tab, _root, live) =>
        editTab(doc, tab, (root) => propsWrite(doc, tab, root, live, props)),
      ),
    [editPanelTab],
  );

  const editHold = useCallback(
    (key: string, pane: string, edit: (ui: UiDoc, address: string) => JsonObject | null): Promise<unknown> => {
      const tab = tabs.find((each) => each.key === key);
      const editUi = tab === undefined ? undefined : layoutOf(tab.machine)?.editUi;
      if (tab === undefined || editUi === undefined) return Promise.resolve(false);
      return editUi((doc) => edit(readUiDoc(doc), paneAddress("local", tab.id, pane)));
    },
    [layoutOf, tabs],
  );
  const answerGrant = useCallback(
    (key: string, pane: string, grantKey: string, endpoint: BrowserEndpoint): Promise<unknown> =>
      editHold(key, pane, (ui, address) => withEndpoint(ui, address, grantKey, endpoint)),
    [editHold],
  );
  const takeBack = useCallback(
    (key: string, pane: string): Promise<unknown> => editHold(key, pane, (ui, address) => withHold(ui, address, null)),
    [editHold],
  );

  const syncDashboardBeside = useCallback(
    (binding: DashboardStateV1): Promise<unknown> => {
      const sessionKey = omoSessionKey(binding);
      if (closedOmoSessions.current.has(sessionKey)) return Promise.resolve(false);
      if (active === null || focused === null || focused.address === null) return Promise.resolve(false);
      const layout = layoutOf(active.machine);
      if (layout === undefined || layout.readOnly !== null) return Promise.resolve(false);
      const existingInActive = active.panes.find((pane) => pane.mod === PANEL_MODS.dashboard);
      if (existingInActive !== undefined) {
        if (sameTarget(PANEL_MODS.dashboard, binding, existingInActive)) return Promise.resolve(false);
        return setPanelProps(active.key, existingInActive.id, binding);
      }
      const paneId = freshId("p");
      const container = freshId("s");
      const copy = active.transient ? written(active) : { id: "", pane: "", root: { children: [], id: "", type: "row" as const } };
      const space = { id: freshId("spc"), folder: "" };
      const source = localOf(focused.address);
      let terminalAt: PaneAt | null = null;
      return layout
        .edit((doc) => {
          terminalAt = null;
          if (closedOmoSessions.current.has(sessionKey)) return null;
          const result = syncDashboardDocEdit(doc, {
            active,
            focused,
            source,
            binding,
            paneId,
            container,
            copy,
            space,
          });
          terminalAt = result.terminalAt;
          return result.doc;
        })
        .then((placed) => {
          if (placed === true && terminalAt !== null) {
            show(tabKey(layout.machineId, terminalAt.tab), terminalAt.pane);
          }
          return placed;
        });
    },
    [active, focused, layoutOf, setPanelProps, show],
  );

  return { openPanel, closePanel, setPanelProps, answerGrant, takeBack, syncDashboardBeside };
}
