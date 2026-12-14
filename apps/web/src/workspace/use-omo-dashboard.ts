import type { DashboardStateV1 } from "@doriface/protocol/panels";
import { useEffect } from "react";
import type { Session } from "./model.ts";
import type { Layout } from "./use-layout.ts";

export function isOmoTerminal(terminal: Session): boolean {
  if (terminal.state !== "live") return false;
  if (terminal.labels["agent"] === "senpi") return true;
  if (typeof terminal.labels["omo_session"] === "string" && terminal.labels["omo_session"].trim() !== "") return true;
  return terminal.status?.app === "senpi";
}

export function omoSessionIdOf(terminal: Session): string | null {
  const raw = terminal.labels["omo_session"];
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed === "" ? null : trimmed;
}

export function resolveOmoDashboardBinding(terminal: Session, layout: Layout): DashboardStateV1 | null {
  if (!isOmoTerminal(terminal)) return null;
  // OSC status can arrive before the extension labels the terminal. There is no session "default" to auto-bind.
  const sessionId = omoSessionIdOf(terminal);
  if (sessionId === null) return null;
  const machine = layout.active?.machine ?? null;
  const sourceCoreId = layout.layoutOf(machine)?.coreId ?? layout.layoutOf(null)?.coreId ?? "local";
  return machine === null
    ? { v: 1, sourceCoreId, sourceId: "omo", sessionId }
    : { v: 1, sourceCoreId, sourceId: "omo", sessionId, on: machine };
}

export function useOmoDashboard(layout: Layout, terminals: readonly Session[]): void {
  const focusedAddr = layout.focused?.mod === null ? layout.focused.address : null;
  const focusedTerminal = focusedAddr === null ? undefined : terminals.find((term) => term.address === focusedAddr);
  const binding =
    layout.restored && focusedTerminal !== undefined ? resolveOmoDashboardBinding(focusedTerminal, layout) : null;
  const bindingKey =
    binding === null ? null : `${binding.sourceCoreId}\0${binding.sourceId}\0${binding.sessionId}\0${binding.on ?? ""}`;
  const activeKey = layout.active?.key ?? null;
  const focusedPaneId = layout.focused?.id ?? null;

  useEffect(() => {
    if (binding === null || layout.syncDashboardBeside === undefined) return;
    void layout.syncDashboardBeside(binding);
  }, [activeKey, focusedPaneId, bindingKey]);
}
