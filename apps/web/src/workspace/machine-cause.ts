import { HC_VERSION_FLOOR, meetsHcFloor, type MachineView } from "@doriface/protocol";
import { workspaceT } from "../i18n/catalogs/workspace.ts";
import { offlineReason, stateReason } from "./machine-state.ts";

/** What to tell a person about an added machine that needs them: what happened, then why and what to do. */
export interface MachineCause {
  readonly title: string;
  readonly detail: string;
  /** A dial now cannot help (its core must be updated there first), so no Retry is offered beside it. */
  readonly retryless?: true;
  /** No refusal names a cause: the machine is simply out of reach, so its pane says what still runs there instead. */
  readonly unexplained?: true;
  /**
   * Only a person can bring it back (a login, a pairing, a host to start, a core to update): its terminals' panes say
   * so in place. Any other cause hc redials past by itself, and the panes keep the screens they had meanwhile.
   */
  readonly needsPerson?: true;
}

const KEEPS_TRYING = () => workspaceT("machineCause.doritermKeepsTrying");

/** The refusals no redial gets past: a person has to pair again, start a host, or add the machine again. */
const PERSON_CODES: ReadonlySet<number> = new Set([4400, 4401, 4403]);

/**
 * A refusal by its close code, whichever dialer printed it: `doriface-host connect` (apps/host/src/connect/dial.ts) and
 * a mesh line (apps/host/src/mesh/line-grants.ts) refuse the same failure with the same code, so it reads the same.
 */
const BY_CODE: Readonly<Record<number, (name: string) => string>> = {
  4400: (name) => workspaceT("machineCause.pairedMachineIdentityChanged", { name }),
  4401: (name) => workspaceT("machineCause.peerNoLongerRecognizesMachine", { name }),
  4403: (name) => workspaceT("machineCause.pairedMachineIdentityChanged", { name }),
  4404: (name) => workspaceT("machineCause.remoteHostStoppedOrDisconnected", { name, retry: KEEPS_TRYING() }),
  4408: (name) => workspaceT("machineCause.machineResponseTimedOut", { name, retry: KEEPS_TRYING() }),
  4429: () => workspaceT("machineCause.tooManyConnectionAttempts"),
};

/**
 * The code in hc's `why`: `(4404)` from doriface-host connect, `(4404 ×2)` from a mesh member the host holds back, and
 * `closed with 4404` from a mesh line's relay socket.
 */
const CODE = /\((4\d{3})\b|closed with (4\d{3})\b/;

/** A mesh line's refusals whose words carry no code (apps/host/src/mesh/line-grants.ts, connect/mesh-bridge.ts). */
const LINE_CAUSES: readonly {
  readonly match: RegExp;
  readonly detail: (name: string) => string;
  readonly needsPerson?: true;
}[] = [
  {
    match: /not a member of this mesh|revoked from the mesh/,
    detail: (name) => workspaceT("machineCause.machineNoLongerInMesh", { name }),
    needsPerson: true,
  },
  {
    match: /the mesh settles/,
    detail: (name) => workspaceT("machineCause.connectionDelayedAfterReconnect", { name, retry: KEEPS_TRYING() }),
  },
  {
    match: /waiting for the dial budget/,
    detail: (name) => workspaceT("machineCause.connectionRetryBackoff", { name, retry: KEEPS_TRYING() }),
  },
  {
    match: /keeps no relay uplink/,
    detail: (name) => workspaceT("machineCause.localRelayDisconnected", { name }),
    needsPerson: true,
  },
  {
    match: /doriface-host is not running/,
    detail: (name) => workspaceT("machineCause.localHostNotRunning", { name }),
    needsPerson: true,
  },
];

function knownCause(name: string, why: string): { readonly detail: string; readonly needsPerson: boolean } | undefined {
  const line = LINE_CAUSES.find((cause) => cause.match.test(why));
  if (line !== undefined) return { detail: line.detail(name), needsPerson: line.needsPerson === true };
  const code = CODE.exec(why);
  const value = code === null ? undefined : Number(code[1] ?? code[2]);
  const detail = value === undefined ? undefined : BY_CODE[value]?.(name);
  return detail === undefined || value === undefined ? undefined : { detail, needsPerson: PERSON_CODES.has(value) };
}

/**
 * An added machine whose herdr-core is below the floor the connected core is held to (#2285): its terminals would fail at
 * their first call. The words are the connected host's (`hostFailure`, connection/host-failure.ts) with the machine
 * named, so either side reads the same. A version hc has not reported, or one with no number, is not judged.
 */
function coreTooOld(name: string, version: string | undefined): MachineCause | undefined {
  const bare = version?.replace(/^hc /, "");
  if (bare === undefined || !/^\d+\.\d+/.test(bare) || meetsHcFloor(bare)) return undefined;
  return {
    title: workspaceT("machineCause.machineNeedsNewerHerdrCore", { name }),
    detail: workspaceT("machineCause.herdrCoreUpdateInstructions", { name, version: bare, minimum: HC_VERSION_FLOOR }),
    retryless: true,
    needsPerson: true,
  };
}

/**
 * Plain words for a machine's state and hc's `why`; undefined while it is connected, unless its core is too old to use.
 * The version is hc's "when last seen", so it is judged only while the line is up: on a machine that is not connected it
 * may be stale, and the line's own cause (a login, a pairing, a host not running) is the one the person can act on.
 */
export function machineCause(
  view: Pick<MachineView, "name" | "state" | "why"> & { readonly version?: string | undefined },
): MachineCause | undefined {
  const { name, state } = view;
  if (state === "connected") return coreTooOld(name, view.version);
  if (state === "reconnecting") {
    return {
      title: workspaceT("machineCause.reconnectingToMachine", { name }),
      detail: workspaceT("machineCause.retryAfterMachineReturns", { value: stateReason(state, name) }),
    };
  }
  if (state === "connecting")
    return { title: stateReason(state, name), detail: workspaceT("machineCause.connectingToMachineNow", { name }) };
  if (state === "needs_login") {
    const detail = workspaceT("machineCause.machineLoginRejected", { name });
    return { title: stateReason(state, name), detail, needsPerson: true };
  }
  const known = knownCause(name, view.why ?? "");
  if (known !== undefined)
    return { title: offlineReason(name), detail: known.detail, ...(known.needsPerson ? { needsPerson: true } : {}) };
  const fallback = workspaceT("machineCause.machineNotResponding", { name, retry: KEEPS_TRYING() });
  return { title: offlineReason(name), detail: fallback, unexplained: true };
}
