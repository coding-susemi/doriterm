import { isJsonObject, type JsonObject } from "@doriface/protocol";
import {
  isContainer,
  modBlock,
  nodeAt,
  panesOf,
  pathTo,
  remoteTerminalOf,
  replaceAt,
  splitEvenly,
  tabsOf,
  type Node,
  type PaneRef,
} from "@doriface/protocol/layout";
import { PANEL_MODS, readDashboardState } from "@doriface/protocol/panels";
import { localOf, samePanelTarget, type LayoutPane, type LayoutTab } from "./layout-model.ts";
import type { PaneAt } from "./pane-writes.ts";

export const sameTarget = (mod: string, props: JsonObject | undefined, pane: Pick<PaneRef, "mod" | "props">): boolean =>
  pane.mod === mod && samePanelTarget(pane.props, props, mod);

export const sameProps = (live: PaneRef, expected: LayoutPane): boolean =>
  JSON.stringify(live.props) === JSON.stringify(expected.props);

export function targetMatches(doc: JsonObject | null, mod: string, props: JsonObject | undefined) {
  return (doc === null ? [] : tabsOf(doc)).flatMap(({ id: tab, root }) =>
    panesOf(root)
      .filter((pane) => sameTarget(mod, props, pane))
      .map((candidate) => ({ tab, candidate })),
  );
}

/** Reuse one live dashboard, unless the pane seen by the caller was closed or edited meanwhile. */
export function dashboardSelection(
  matches: ReturnType<typeof targetMatches>,
  expectedTab: LayoutTab | undefined,
  expected: LayoutPane | undefined,
): PaneAt | null {
  const match = matches.length === 1 ? matches[0] : undefined;
  if (
    match === undefined ||
    (expected !== undefined &&
      (match.tab !== expectedTab?.id || match.candidate.id !== expected.id || !sameProps(match.candidate, expected)))
  )
    return null;
  return { tab: match.tab, pane: match.candidate.id };
}

/** Only the dashboard binding belongs in the document; everything else lives on the device. */
export function persistedProps(mod: string, props: JsonObject): JsonObject {
  if (mod !== PANEL_MODS.dashboard) return props;
  return Object.fromEntries(
    Object.entries(props).filter(([key]) => ["v", "sourceCoreId", "sourceId", "sessionId", "on"].includes(key)),
  );
}

export function propsWrite(doc: JsonObject, tab: string, root: Node, pane: PaneRef, props: JsonObject): Node | null {
  if (pane.mod === null) return null;
  const path = pathTo(root, pane.id);
  const block = path === null ? null : nodeAt(root, path);
  if (path === null || block === null || isContainer(block)) return null;
  const content = isJsonObject(block["content"]) ? block["content"] : {};
  const before = pane.props ?? {};
  const patch = persistedProps(pane.mod, props);
  if (Object.entries(patch).every(([name, value]) => before[name] === value)) return null;
  const next = persistedProps(pane.mod, { ...before, ...patch });
  if (pane.mod === PANEL_MODS.dashboard && readDashboardState(next) === null) return null;
  if (
    !sameTarget(pane.mod, next, pane) &&
    targetMatches(doc, pane.mod, next).some((match) => match.tab !== tab || match.candidate.id !== pane.id)
  )
    return null;
  return replaceAt(root, path, () => ({ ...block, content: { ...content, props: next } }));
}

/** Re-resolve by id and expected target, not by whichever block now occupies the old position. */
export function stillThere(panes: readonly PaneRef[], expected: LayoutPane): PaneRef | undefined {
  const matches = panes.filter((pane) => pane.id === expected.id);
  const pane = matches.length === 1 ? matches[0] : undefined;
  if (pane === undefined) return undefined;
  const remote = expected.mod === null && expected.address !== null ? remoteTerminalOf(pane) : null;
  if (remote !== null) {
    return remote.terminal === localOf(expected.address ?? "") ? pane : undefined;
  }
  if (pane.mod !== expected.mod) return undefined;
  if (pane.terminal !== (expected.address === null ? null : localOf(expected.address))) return undefined;
  const mod = pane.mod;
  if (mod === null) return pane;
  const same = (each: PaneRef) => sameTarget(mod, expected.props ?? undefined, each);
  if (!same(pane)) return undefined;
  if (mod === PANEL_MODS.dashboard && (pane.props?.["v"] !== expected.props?.["v"] || panes.filter(same).length !== 1))
    return undefined;
  return pane;
}

export function besideWrite(
  root: Node,
  anchor: PaneRef,
  expected: LayoutPane | undefined,
  mod: string,
  props: JsonObject | undefined,
  newPane: string,
  container: string,
  claimed: boolean,
  select: (id: string) => void,
): Node | null {
  const panes = panesOf(root);
  const kept = expected === undefined ? undefined : stillThere(panes, expected);
  if (expected !== undefined && (kept === undefined || !sameProps(kept, expected))) return null;
  const same = kept !== undefined && sameTarget(mod, props, kept);
  if (!same && claimed) return null;
  if (kept === undefined) {
    const next = splitEvenly(root, anchor.id, "row", modBlock(newPane, mod, props), container);
    if (next !== null) select(newPane);
    return next;
  }
  const shown = Object.entries(props ?? {}).every(
    ([key, value]) => JSON.stringify(kept.props?.[key]) === JSON.stringify(value),
  );
  const path = pathTo(root, kept.id);
  if (path === null) return null;
  select(kept.id);
  if (same && shown) return null;
  return replaceAt(root, path, () => modBlock(kept.id, mod, props));
}
