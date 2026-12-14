import { expect, test } from "bun:test";
import { PANEL_MODS } from "@doriface/protocol/panels";
import { panelIcon } from "./panel-icon.tsx";

test("a Sessions or Dashboard tab draws the same icon every time; a terminal tab or an unknown panel draws none here", () => {
  const clock = panelIcon(PANEL_MODS.sessions);
  expect(clock).toBeDefined();
  expect(panelIcon(PANEL_MODS.sessions)).toBe(clock);
  const dashboard = panelIcon(PANEL_MODS.dashboard);
  expect(dashboard).toBeDefined();
  expect(panelIcon(PANEL_MODS.dashboard)).toBe(dashboard);
  expect(panelIcon(null)).toBeUndefined();
  expect(panelIcon("someone.else")).toBeUndefined();
});
