import { arrangeIds, type DocEdit, DocWriteError, moveInOrder } from "@doriface/protocol/layout";
import { workspaceT } from "../i18n/catalogs/workspace.ts";
import type { MachineEntry } from "./machines.ts";

/**
 * The list as the person ordered it (`arrangeIds`): machines are matched by their permanent core id, so a renamed
 * machine keeps its place, and the ones the stored order does not name follow in the default order.
 */
export function arrangeMachines(entries: readonly MachineEntry[], stored: readonly string[] | null): MachineEntry[] {
  const byId = new Map(entries.map((entry) => [entry.core, entry]));
  return arrangeIds(
    entries.map((entry) => entry.core),
    stored,
  ).flatMap((id) => byId.get(id) ?? []);
}

/** The edit that moves one machine (by core id) to index `to` of the list as it stands when it is written. */
export const moveMachine = (entries: readonly MachineEntry[], core: string, to: number): DocEdit =>
  moveInOrder(
    entries.map((entry) => entry.core),
    core,
    to,
  );

/**
 * The notice for a move the machine order did not take, in the machine order's own words (never the layout's, whose
 * document error it is): what happened, then why. The toast's Retry is the next step (DESIGN.md 5(f)).
 */
export function orderNotSaved(cause: unknown): { readonly title: string; readonly description: string } {
  const title = workspaceT("machineOrder.deviceOrderNotSaved");
  if (cause instanceof DocWriteError) {
    return cause.kind === "conflict"
      ? { title, description: workspaceT("machineOrder.deviceOrderConflict") }
      : { title, description: workspaceT("machineOrder.deviceOrderChangeUnavailable", { reason: cause.detail }) };
  }
  return {
    title,
    description: workspaceT("machineOrder.deviceOrderWriteFailed", {
      reason: cause instanceof Error ? cause.message : String(cause),
    }),
  };
}
