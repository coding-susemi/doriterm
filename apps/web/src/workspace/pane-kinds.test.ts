import { expect, test } from "bun:test";
import { PANEL_MODS } from "@doriface/protocol/panels";
import { paneKindOf } from "./pane-kinds.tsx";
import { samePanelTarget } from "./layout-model.ts";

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
