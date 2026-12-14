import { settingsExtraT, useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import { Button, Dialog, McpClientRow, SettingRow, Switch, cn } from "@doriface/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { desktopDevices } from "../desktop/device-bridge.ts";
import { desktopMcp, type DesktopMcpAnswer, type DesktopMcpClient } from "../desktop/mcp-bridge.ts";
import { desktopPairOffer } from "../desktop/pair-bridge.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";
import { McpConnectDialog } from "./mcp-connect-dialog.tsx";
import { clientName, mcpView, turnOffLine, type McpView } from "./mcp-view.ts";
import { listRowClass } from "./settings-layout.tsx";

function getDescription() {
  return settingsExtraT("mcp-section.lets-a-paired-device-speak-mcp-to");
}

export interface McpClientsProps {
  readonly view: McpView;
  readonly busy: boolean;
  readonly note: string | null;
  readonly onSwitch: (on: boolean) => void;
  readonly onConnect: (() => void) | null;
  readonly onDisconnect: (client: DesktopMcpClient) => void;
}

/** The section as it reads for one state; the state comes from the host, and every act is a callback. */
export function McpClients({ view, busy, note, onSwitch, onConnect, onDisconnect }: McpClientsProps) {
  const st = useSettingsExtraT();
  const connect =
    onConnect === null ? null : (
      <Button variant="primary" onClick={onConnect}>
        {st("mcp-section.connect-an-mcp-client")}
      </Button>
    );
  return (
    <>
      {view.kind === "unavailable" || view.kind === "asking" ? (
        <SettingRow
          inline
          title={st("mcp-section.mcp-clients")}
          description={getDescription()}
          disabledReason={view.kind === "asking" ? st("mcp-section.asking-this-computer-s-host") : view.reason}
          // Controlled here too: the same switch becomes the live one once the host answers, and one that started
          // uncontrolled would keep showing off.
          control={(reason) => (
            <Switch aria-label={st("mcp-section.mcp-clients-on-this-computer")} checked={false} disabled {...reason} />
          )}
        />
      ) : (
        <SettingRow
          inline
          title={st("mcp-section.mcp-clients")}
          description={getDescription()}
          control={
            <Switch
              aria-label={st("mcp-section.mcp-clients-on-this-computer")}
              checked={view.kind === "on"}
              disabled={busy}
              onCheckedChange={onSwitch}
            />
          }
        />
      )}
      {view.kind !== "on" ? null : (
        <>
          <div data-list-row className={cn(listRowClass, "flex-wrap justify-between")}>
            <h3 className="text-base text-foreground">
              {view.clients.length === 0
                ? st("mcp-section.no-mcp-client-is-connected-to-this")
                : st("mcp-section.connected-clients")}
            </h3>
            {connect}
          </div>
          {view.clients.map((client, index) => (
            <McpClientRow
              // One device may hold several sessions, so the id alone does not name a row.
              key={`${client.id}-${index}`}
              name={clientName(client)}
              connected={st("mcp-section.connected-now")}
              onDisconnect={() => onDisconnect(client)}
              details={
                <p>
                  {st("mcp-section.device-id")} <code className="font-mono text-foreground">{client.id}</code>
                </p>
              }
            />
          ))}
        </>
      )}
      {note === null ? null : (
        <p role="status" className="text-prose text-muted-foreground">
          {note}
        </p>
      )}
    </>
  );
}

/**
 * This computer's MCP switch, the clients connected through it, and the way to connect or disconnect one. It draws
 * nothing unless this app runs on its own host: the shell relays every answer from the running doriface-host.
 */
export function McpSection() {
  const st = useSettingsExtraT();
  const mcp = useMemo(() => desktopMcp(), []);
  const devices = useMemo(() => desktopDevices(), []);
  const pair = useMemo(() => desktopPairOffer(), []);
  const [answer, setAnswer] = useState<DesktopMcpAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [turningOff, setTurningOff] = useState(false);
  const [disconnecting, setDisconnecting] = useState<DesktopMcpClient | null>(null);
  const [connecting, setConnecting] = useState(false);
  const view = mcpView(answer);

  const ask = useCallback(
    async (request: "state" | "on" | "off"): Promise<void> => {
      if (mcp === null) return;
      setBusy(true);
      try {
        setAnswer(await mcp(request));
      } catch (error) {
        setAnswer({ state: "unavailable", reason: error instanceof Error ? error.message : String(error) });
      } finally {
        setBusy(false);
      }
    },
    [mcp],
  );
  useEffect(() => {
    void ask("state");
  }, [ask]);

  if (mcp === null) return null;

  const disconnect = async (client: DesktopMcpClient): Promise<void> => {
    setDisconnecting(null);
    if (devices === null) return;
    try {
      const revoked = await devices.revoke(client.id);
      setNote(
        revoked.state === "revoked"
          ? st("devices.revoked-access", { name: revoked.device.name })
          : revoked.state === "not-found"
            ? st("mcp-section.that-client-is-not-a-device-paired")
            : revoked.reason,
      );
    } catch (error) {
      setNote(error instanceof Error ? error.message : String(error));
    }
    await ask("state");
  };

  return (
    <>
      <McpClients
        view={view}
        busy={busy}
        note={note}
        onSwitch={(on) => {
          setNote(null);
          if (!on && view.kind === "on" && view.clients.length > 0) return setTurningOff(true);
          void ask(on ? "on" : "off");
        }}
        onConnect={pair === null ? null : () => setConnecting(true)}
        onDisconnect={setDisconnecting}
      />
      <Dialog
        open={turningOff}
        alert
        title={st("mcp-section.turn-mcp-off-on-this-computer")}
        description={turnOffLine(view.kind === "on" ? view.clients.length : 0)}
        className="w-[min(28rem,calc(100%-2rem))]"
        onOpenChange={(next) => {
          if (!next) setTurningOff(false);
        }}
        actions={
          <>
            <Button variant="ghost" onClick={() => setTurningOff(false)}>
              {st("mcp-section.cancel")}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setTurningOff(false);
                void ask("off");
              }}
            >
              {st("mcp-section.turn-mcp-off")}
            </Button>
          </>
        }
      />
      <Dialog
        open={disconnecting !== null}
        alert
        title={st("mcp-section.disconnect", {
          value1: disconnecting === null ? st("mcp-section.this-client") : clientName(disconnecting),
        })}
        description={st("mcp-section.its-sessions-close-at-once-and-it")}
        className="w-[min(28rem,calc(100%-2rem))]"
        onOpenChange={(next) => {
          if (!next) setDisconnecting(null);
        }}
        actions={
          <>
            <Button variant="ghost" onClick={() => setDisconnecting(null)}>
              {st("mcp-section.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (disconnecting !== null) void disconnect(disconnecting);
              }}
            >
              {st("mcp-section.disconnect-2")}
            </Button>
          </>
        }
      />
      {pair === null ? null : (
        <McpConnectDialog
          open={connecting}
          pair={pair}
          onClose={(paired) => {
            if (paired) trackFeatureUsed("mcp_connect");
            setConnecting(false);
            void ask("state");
          }}
        />
      )}
    </>
  );
}
