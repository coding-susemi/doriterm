import { useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import { Button, Dialog } from "@doriface/ui";
import type { DesktopPairAnswer, PairOfferRequest } from "../desktop/pair-bridge.ts";
import { AgentInvite, usePairOffer } from "./agent-invite.tsx";

export interface McpConnectDialogProps {
  readonly open: boolean;
  /** Called when the dialog closes, with whether a client paired while it was open. */
  readonly onClose: (paired: boolean) => void;
  readonly pair: (request: PairOfferRequest) => Promise<DesktopPairAnswer>;
}

/**
 * Connects an MCP client to this computer in the two steps a person takes: pair the assistant's computer with the
 * host's own pairing offer, then paste the config that names this host. Nothing here is MCP-specific on the host: the
 * client is one more paired device.
 */
export function McpConnectDialog({ open, onClose, pair }: McpConnectDialogProps) {
  const st = useSettingsExtraT();
  const offer = usePairOffer(pair, open);
  const { view, again } = offer;
  const close = (): void => {
    onClose(view.kind === "paired");
  };
  const retry = view.kind === "expired" || view.kind === "unavailable";

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={
        view.kind === "paired"
          ? st("mcp-connect-dialog.the-client-is-paired")
          : st("mcp-connect-dialog.connect-an-mcp-client")
      }
      description={view.kind === "paired" ? undefined : st("mcp-connect-dialog.it-pairs-like-a-phone-and-gets")}
      className="w-[min(30rem,calc(100%-2rem))]"
      actions={
        <>
          <Button variant={view.kind === "paired" ? "primary" : "ghost"} onClick={close}>
            {view.kind === "paired" ? st("mcp-connect-dialog.done") : st("mcp-connect-dialog.close")}
          </Button>
          {retry ? (
            <Button variant="primary" onClick={again}>
              {st("mcp-connect-dialog.open-a-new-invite")}
            </Button>
          ) : null}
        </>
      }
    >
      <AgentInvite pair={pair} offer={offer} />
    </Dialog>
  );
}
