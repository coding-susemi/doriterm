import type { JsonObject } from "@doriface/protocol";
import {
  addTab,
  childrenOf,
  docSpaces,
  editTab,
  freshId,
  isContainer,
  modBlock,
  nodeAt,
  panesOf,
  pathTo,
  removePane,
  removeTab,
  replaceAt,
  tabsOf,
  type Node,
  type PaneRef,
} from "@doriface/protocol/layout";
import { isJsonObject } from "@doriface/protocol";
import {
  paneAddress,
  PANEL_MODS,
  readUiDoc,
  withEndpoint,
  withHold,
  type BrowserEndpoint,
  type UiDoc,
} from "@doriface/protocol/panels";
import { useCallback } from "react";
import { BROWSER_MOD } from "../browser/browser-kind.ts";
import { tabKey } from "../layout/view.ts";
import { type TelemetryFeature, trackFeatureUsed } from "../telemetry/track.ts";
import { VIEWER_MODS } from "../viewer/viewer-kind.ts";
import { shownIn } from "./adoption.ts";
import { localOf, type LayoutPane, type LayoutTab } from "./layout-model.ts";
import { besideWrite, sameProps, sameTarget, stillThere } from "./panel-writes.ts";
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
 * a pane of the same kind in that tab is reused (#3195), except dashboards, which are reused only for the same binding.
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

export function usePanels({ active, tabs, layoutOf, show, focused }: PanelDeps): Panels {
  const openBeside = useCallback(
    (mod: string, props: JsonObject | undefined): Promise<unknown> | null => {
      if (active === null || focused === null) return null;
      const layout = layoutOf(active.machine);
      if (layout === undefined || layout.readOnly !== null) return null;
      const expected = active.panes.find((pane) =>
        mod === PANEL_MODS.dashboard ? sameTarget(mod, props, pane) : pane.mod === mod,
      );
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
          if (copy !== null && adopted === null) {
            adopted = shownIn(doc, source);
            if (adopted === null) {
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
                  : besideWrite(root, live, expected, mod, props, paneId, container, (pane) => {
                      selection.at = { tab, pane };
                    });
              });
        })
        .then((placed) => {
          if (selection.at !== null) show(tabKey(layout.machineId, selection.at.tab), selection.at.pane);
          return placed;
        });
    },
    [active, focused, layoutOf, show],
  );

  const openPanel = useCallback(
    (mod: string, name: string, props?: JsonObject, options?: OpenPanelOptions): Promise<unknown> => {
      const feature = PANE_FEATURES.get(mod);
      if (feature !== undefined) trackFeatureUsed(feature);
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
          const live = doc === null ? [] : tabsOf(doc);
          const matches = live.flatMap(({ id: tabId, root }) =>
            panesOf(root)
              .filter((each) => sameTarget(mod, props, each))
              .map((candidate) => ({ tab: tabId, candidate })),
          );
          if (matches.length !== 0) {
            if (mod === PANEL_MODS.dashboard && matches.length !== 1) return null;
            const match =
              pane === undefined
                ? mod === PANEL_MODS.dashboard
                  ? matches[0]
                  : undefined
                : matches.find(
                    (entry) =>
                      entry.tab === found?.id && entry.candidate.id === pane.id && sameProps(entry.candidate, pane),
                  );
            if (match !== undefined) selection.at = { tab: match.tab, pane: match.candidate.id };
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
    (key: string, pane: string): Promise<unknown> =>
      editPanelTab(key, pane, (doc, tab, root) =>
        onlyPane(root) ? removeTab(doc, tab) : editTab(doc, tab, (live) => removePane(live, pane)),
      ),
    [editPanelTab],
  );

  const setPanelProps = useCallback(
    (key: string, pane: string, props: JsonObject): Promise<unknown> =>
      editPanelTab(key, pane, (doc, tab, _root, live) =>
        editTab(doc, tab, (root) => {
          const path = pathTo(root, pane);
          const block = path === null ? null : nodeAt(root, path);
          if (path === null || block === null || isContainer(block)) return null;
          const content = isJsonObject(block["content"]) ? block["content"] : {};
          const before = isJsonObject(content["props"]) ? content["props"] : {};
          if (Object.entries(props).every(([name, value]) => before[name] === value)) return null;
          const next = { ...before, ...props };
          const mod = live.mod;
          if (mod === null || panesOf(root).some((sibling) => sibling.id !== pane && sameTarget(mod, next, sibling)))
            return null;
          return replaceAt(root, path, () => ({ ...block, content: { ...content, props: next } }));
        }),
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

  return { openPanel, closePanel, setPanelProps, answerGrant, takeBack };
}
