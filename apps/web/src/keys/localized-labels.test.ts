import { describe, expect, test } from "bun:test";
import { ago, reachableMachines } from "../devices/devices-model.ts";
import { specialKey, specialKeyName } from "../keybar/catalog.ts";
import { packEntries, packName } from "../keybar/entries.ts";
import { defaultSettings } from "../keybar/settings.ts";
import { actionFor, actionGroupLabel, actionLabel } from "./actions.ts";

describe("Devices and Keys localization", () => {
  test("formats Korean device ages and totals in their natural order", () => {
    expect(ago(0, 120_000, "ko")).toBe("2분 전");
    expect(reachableMachines([], "ko").spoken).toBe("머신 0대 중 0대에 연결 가능");
  });

  test("localizes key and pack names without changing the keys sent", () => {
    const paste = specialKey("paste");
    expect(paste && specialKeyName(paste, "ko")).toBe("붙여넣기");
    expect(packName("navigation", "ko")).toBe("이동 키");
    expect(packEntries(defaultSettings(), "tmux", "ko").find((key) => key.id === "tmux-new")).toMatchObject({
      label: "새 창",
      name: "새 창",
      bytes: "\u0002c",
    });
  });

  test("localizes shortcut groups, numbered actions, and arbitrary sent text", () => {
    const select = actionFor("tab.select:2");
    const send = actionFor("send:hello");
    expect(actionGroupLabel("terminal", "ko")).toBe("터미널");
    expect(select && actionLabel(select, "ko")).toBe("2번 탭으로 이동");
    expect(send && actionLabel(send, "ko")).toBe('"hello" 보내기');
  });
});
