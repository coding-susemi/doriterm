import type { JsonObject } from "@doriface/protocol";
import {
  childrenOf,
  editTab,
  isContainer,
  modBlock,
  panesOf,
  removePane,
  removeTab,
  splitPane,
  tabsOf,
  type Node,
} from "@doriface/protocol/layout";
import { PANEL_MODS, type DashboardStateV1 } from "@doriface/protocol/panels";
import { shownIn } from "./adoption.ts";
import type { LayoutPane, LayoutTab } from "./layout-model.ts";
import { propsWrite, sameTarget, stillThere } from "./panel-writes.ts";
import { transientSplitWrite, type NewTab, type PaneAt } from "./pane-writes.ts";

export function omoSessionKey(binding: Pick<DashboardStateV1, "sourceCoreId" | "sessionId" | "on">): string {
  return `${binding.sourceCoreId}\0${binding.on ?? ""}\0${binding.sessionId}`;
}

function onlyPane(root: Node): boolean {
  if (!isContainer(root)) return true;
  const children = childrenOf(root);
  const child = children.length === 1 ? children[0] : undefined;
  return child !== undefined && onlyPane(child);
}

function stripOtherDashboards(doc: JsonObject | null, keepTabId: string | null): JsonObject | null {
  if (doc === null) return null;
  let nextDoc: JsonObject | null = doc;
  for (const tab of tabsOf(doc)) {
    if (tab.id === keepTabId) continue;
    const dashPanes = panesOf(tab.root).filter((pane) => pane.mod === PANEL_MODS.dashboard);
    for (const pane of dashPanes) {
      const snapshotDoc: JsonObject | null = nextDoc;
      if (snapshotDoc === null) break;
      const liveRoot: Node | undefined = tabsOf(snapshotDoc).find((each) => each.id === tab.id)?.root;
      if (liveRoot === undefined) continue;
      nextDoc = onlyPane(liveRoot)
        ? removeTab(snapshotDoc, tab.id)
        : editTab(snapshotDoc, tab.id, (root) => removePane(root, pane.id));
    }
  }
  return nextDoc;
}

export interface SyncDashboardEditInput {
  readonly active: LayoutTab;
  readonly focused: LayoutPane;
  readonly source: string;
  readonly binding: DashboardStateV1;
  readonly paneId: string;
  readonly container: string;
  readonly copy: NewTab & { readonly pane: string };
  readonly space: { readonly id: string; readonly folder: string };
}

export function syncDashboardDocEdit(
  doc: JsonObject | null,
  input: SyncDashboardEditInput,
): { readonly doc: JsonObject | null; readonly terminalAt: PaneAt | null } {
  const { active, focused, source, binding, paneId, container, copy, space } = input;
  const bindingProps: JsonObject = { ...binding };
  const adopted = active.transient ? shownIn(doc, source) : null;
  const targetTabId = adopted?.tab ?? (active.transient ? null : active.id);

  if (doc !== null && targetTabId !== null) {
    const targetRoot = tabsOf(doc).find((each) => each.id === targetTabId)?.root;
    const existing = targetRoot === undefined ? undefined : panesOf(targetRoot).find((p) => p.mod === PANEL_MODS.dashboard);
    if (targetRoot !== undefined && existing !== undefined) {
      const cleaned = stripOtherDashboards(doc, targetTabId);
      if (sameTarget(PANEL_MODS.dashboard, bindingProps, existing)) {
        return { doc: cleaned === doc ? null : cleaned, terminalAt: null };
      }
      if (cleaned === null) return { doc: null, terminalAt: null };
      const updated = editTab(cleaned, targetTabId, (root) => propsWrite(cleaned, targetTabId, root, existing, bindingProps));
      return { doc: updated ?? (cleaned === doc ? null : cleaned), terminalAt: null };
    }
  }

  const cleanedDoc = stripOtherDashboards(doc, targetTabId);
  if (active.transient && adopted === null) {
    const split = { axis: "row" as const, block: modBlock(paneId, PANEL_MODS.dashboard, bindingProps), container };
    const write = transientSplitWrite(cleanedDoc, source, "", copy, split, space);
    if (write.doc === null) return { doc: null, terminalAt: null };
    const placed = shownIn(write.doc, source);
    return {
      doc: write.doc,
      terminalAt: placed ?? { tab: copy.id, pane: copy.pane },
    };
  }

  if (cleanedDoc === null || targetTabId === null) return { doc: null, terminalAt: null };
  const anchor = { ...focused, id: adopted?.pane ?? focused.id };
  const nextDoc = editTab(cleanedDoc, targetTabId, (root) => {
    const live = stillThere(panesOf(root), anchor);
    if (live === undefined) return null;
    return splitPane(root, live.id, "row", modBlock(paneId, PANEL_MODS.dashboard, bindingProps), container);
  });
  return { doc: nextDoc, terminalAt: null };
}
