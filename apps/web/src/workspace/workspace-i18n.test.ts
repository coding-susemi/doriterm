import { getLocalePreference, setLocalePreference } from "@doriface/i18n";
import { expect, test } from "bun:test";
import { workspaceT } from "../i18n/catalogs/workspace.ts";
import { stateLabel } from "./machine-state.ts";
import { spaceSummary } from "./phone-space-rows.ts";
import { reconnectingLabel } from "./reconnect-status.tsx";

// These helpers are imported before the preference changes: no text may be frozen to the startup locale.
test("workspace helper copy follows locale changes and preserves English count variants", () => {
  const original = getLocalePreference();
  try {
    setLocalePreference("en");
    expect(stateLabel("unreachable")).toBe("offline");
    expect(spaceSummary("laptop", 1, [])).toBe("laptop · 1 tab");
    expect(spaceSummary("laptop", 2, [])).toBe("laptop · 2 tabs");
    expect(reconnectingLabel("laptop", 4)).toBe("Reconnecting to laptop in 4 s");

    setLocalePreference("ko");
    expect(stateLabel("unreachable")).toBe("오프라인");
    expect(spaceSummary("laptop", 1, [])).toBe("laptop · 탭 1개");
    expect(spaceSummary("laptop", 2, [])).toBe("laptop · 탭 2개");
    expect(reconnectingLabel("laptop", 4)).toBe("4초 후 laptop에 다시 연결");
    expect(workspaceT("count.terminalMany", { count: 3 })).toBe("터미널 3개");
  } finally {
    setLocalePreference(original);
  }
});
