import { panelsRuntimeT } from "../i18n/catalogs/panels-runtime.ts";
import type { JsonObject } from "@doriface/protocol";
import { panesOf, tabsOf } from "@doriface/protocol/layout";

const HALVES = {
  row: ["place-words.left", "place-words.right"],
  column: ["place-words.top", "place-words.bottom"],
} as const;

/** Where a stopped terminal sat, in words: "was in tab api, left half". Undefined when no tab of the doc shows it. */
export function placeWords(doc: JsonObject, local: string): string | undefined {
  const tabs = tabsOf(doc);
  for (const tab of tabs) {
    const panes = panesOf(tab.root);
    const index = panes.findIndex(({ terminal }) => terminal === local);
    if (index === -1) continue;
    // An unnamed tab is the number the strip shows for it: its place among its space's tabs.
    const number = tabs.filter((each) => each.space === tab.space).indexOf(tab) + 1;
    const name = tab.name === "" ? number : tab.name;
    const type = tab.root["type"];
    const halves = panes.length === 2 && (type === "row" || type === "column") ? HALVES[type] : undefined;
    if (panes.length === 1) return panelsRuntimeT("place-words.tab", { name });
    const half = halves?.[index];
    const where =
      half === undefined
        ? panelsRuntimeT("place-words.pane", { index: index + 1, total: panes.length })
        : panelsRuntimeT(half);
    return panelsRuntimeT("place-words.tab-and-pane", { name, where });
  }
  return undefined;
}
