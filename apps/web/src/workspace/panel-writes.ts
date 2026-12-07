import type { JsonObject } from "@doriface/protocol";
import { modBlock, panesOf, pathTo, replaceAt, splitEvenly, type Node, type PaneRef } from "@doriface/protocol/layout";
import { PANEL_MODS } from "@doriface/protocol/panels";
import { localOf, samePanelTarget, type LayoutPane } from "./layout-model.ts";

export const sameTarget = (mod: string, props: JsonObject | undefined, pane: Pick<PaneRef, "mod" | "props">): boolean =>
  pane.mod === mod && samePanelTarget(pane.props, props, mod);

export const sameProps = (live: PaneRef, expected: LayoutPane): boolean =>
  JSON.stringify(live.props) === JSON.stringify(expected.props);

/** Re-resolve by id and expected target, not by whichever block now occupies the old position. */
export function stillThere(panes: readonly PaneRef[], expected: LayoutPane): PaneRef | undefined {
  const matches = panes.filter((pane) => pane.id === expected.id);
  const pane = matches.length === 1 ? matches[0] : undefined;
  if (pane === undefined || pane.mod !== expected.mod) return undefined;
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
  select: (id: string) => void,
): Node | null {
  const panes = panesOf(root);
  const kept = expected === undefined ? undefined : stillThere(panes, expected);
  if (expected !== undefined && (kept === undefined || !sameProps(kept, expected))) return null;
  const siblings = panes.filter((pane) => pane.id !== kept?.id && sameTarget(mod, props, pane));
  if (siblings.length > 0) {
    // A single dashboard another device just opened can be focused without mutating it.
    const dashboard =
      mod === PANEL_MODS.dashboard && expected === undefined && siblings.length === 1 ? siblings[0] : undefined;
    if (dashboard !== undefined) select(dashboard.id);
    return null;
  }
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
  if (sameTarget(mod, props, kept) && (mod === PANEL_MODS.dashboard || shown)) return null;
  return replaceAt(root, path, () => modBlock(kept.id, mod, props));
}
