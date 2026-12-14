import { workspaceT } from "../i18n/catalogs/workspace.ts";

/** hc's states in the sidebar's words; the offline notice and action reasons use the same word. */
export function stateLabel(state: string): string {
  switch (state) {
    case "needs_login":
      return workspaceT("machineState.needsLogin");
    case "unreachable":
      return workspaceT("machineState.offline");
    case "connected":
      return workspaceT("machineState.connected");
    case "connecting":
      return workspaceT("machineState.connecting");
    case "reconnecting":
      return workspaceT("machineState.reconnecting");
    default:
      return state;
  }
}

/** A named machine's state in the same words as its row, also used by notices and action reasons. */
export const stateReason = (state: string, name: string): string =>
  state === "needs_login"
    ? workspaceT("machineState.needsLoginNamed", { name })
    : workspaceT("machineState.named", { name, state: stateLabel(state) });

/** The existing offline notice's wording, also used when an action must wait for the machine. */
export const offlineReason = (name = workspaceT("machineState.theMachine")): string => stateReason("unreachable", name);

/** The offline pane's own title (mockup 08): the pane is where the person looks, so it says what failed, not the state. */
export const unreachableTitle = (name: string): string => workspaceT("machineState.unreachableNamed", { name });
