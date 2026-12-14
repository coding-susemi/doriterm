import type { Terminal } from "@doriface/protocol";
import type { TerminalsState } from "../roster/terminals-state.ts";
import { machineOf } from "./model.ts";

import { getLocale } from "@doriface/i18n";
import { workspaceT } from "../i18n/catalogs/workspace.ts";

const SHOWS_AGAIN = () => workspaceT("machineOfflineCopy.terminalsReappearAfterRelayConnects");

/**
 * How many of a machine's terminals were still running when it dropped; undefined until the core's first answer, so an
 * unknown count never reads as none (DESIGN.md: an unknown state never reads as empty).
 */
export function stillRunning(state: TerminalsState, machine: string): number | undefined {
  if (!state.loaded) return undefined;
  return state.terminals.filter(
    (terminal: Terminal) => machineOf(terminal.address) === machine && terminal.finished_ms == null,
  ).length;
}

/** What an unreachable machine's pane says about its work: it is still running there, never gone. */
export function stillRunningDetail(running: number | undefined): string {
  if (running === 1) return workspaceT("machineOfflineCopy.singleTerminalStillRunning");
  if (running === undefined || running === 0)
    return workspaceT("machineOfflineCopy.terminalsStillRunning", { reappears: SHOWS_AGAIN() });
  return workspaceT("machineOfflineCopy.terminalCountStillRunning", { running, reappears: SHOWS_AGAIN() });
}

const STEPS: readonly (readonly [Intl.RelativeTimeFormatUnit, number])[] = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

/** "Last contact 4 minutes ago": the time the machine stopped answering, in words; under a minute reads "just now". */
export function lastContact(sinceMs: number, nowMs: number): string {
  const age = Math.max(0, nowMs - sinceMs);
  const step = STEPS.find(([, size]) => age >= size);
  if (step === undefined) return workspaceT("machineOfflineCopy.lastContactJustNow");
  const [unit, size] = step;
  return workspaceT("machineOffline.lastContact", {
    time: new Intl.RelativeTimeFormat(getLocale(), { numeric: "auto" }).format(-Math.floor(age / size), unit),
  });
}
