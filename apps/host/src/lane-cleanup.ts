import { HcRpcError, type Terminal } from "@doriface/protocol";

export const LANE_RECEIPT = "dori.verified";

interface LaneCore {
  get(address: string): Promise<Terminal>;
  remove(address: string): Promise<unknown>;
}

/** Dori sends this handoff only after verifying Done and failing a direct rm. Never infer Done from exit alone. */
export async function removeVerifiedLane(core: LaneCore, address: string): Promise<string | undefined> {
  if (/(?:^|\/)(?:t8s|t9d)$/iu.test(address)) return undefined;
  const pane = await core.get(address);
  const end = pane.finished_ms;
  if (
    pane.address !== address ||
    pane.state !== "finished" ||
    !Number.isSafeInteger(pane.created_ms) ||
    pane.created_ms <= 0 ||
    end == null ||
    !Number.isSafeInteger(end) ||
    end < pane.created_ms ||
    pane.labels[LANE_RECEIPT] !== `${pane.created_ms}:${end}` ||
    !(pane.reason === "killed" || (pane.reason === "exited" && pane.exit_code === 0)) ||
    /viewer|OmO (Todo|Collab|Workers|DAG)\b/iu.test(
      JSON.stringify([pane.labels, pane.title, pane.name, pane.argv, pane.status, pane.foreground]),
    )
  )
    return undefined;
  await core.remove(address);
  try {
    await core.get(address);
  } catch (error) {
    if (error instanceof HcRpcError && error.kind === "not_found")
      return `lane: removed ${address}@${pane.created_ms}:${end}; not_found`;
    throw error;
  }
  throw new Error(`lane: removal unconfirmed for ${address}`);
}
