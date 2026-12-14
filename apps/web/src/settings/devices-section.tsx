import { settingsExtraT, useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import { Button, SettingRow, TechnicalDetails } from "@doriface/ui";
import { Laptop, Monitor, Server } from "lucide-react";
import type { ReactNode } from "react";
import { hostFailure } from "../connection/host-failure.ts";
import { useConnection, useConnectionSettings, type ConnectionState } from "../connection/store.ts";
import { hostRouteOf } from "./host-route.ts";
import { PairDeviceOffer } from "./pair-device-offer.tsx";
import { deviceSummary, type PairedDevicesView } from "./paired-devices.ts";
import { RevokeDeviceDialog, usePairedDevices } from "./use-paired-devices.tsx";
import { sessionPathLabel } from "./session-path.ts";
import { linkFacts } from "./round-trip.ts";
import { useHostRoundTrip } from "./use-host-round-trip.ts";
import { desktopBridge } from "../desktop/bridge.ts";
import { admissionText, useAdmission } from "../mesh/admission.ts";
import { useBrowserMembership } from "../mesh/membership-state.ts";
import { MembershipDeviceSection } from "./membership-device.tsx";

function describe(state: ConnectionState): ReactNode {
  switch (state.phase) {
    case "open":
      // A session being carried on is not connected: say why the host is not back, once a dial has said (#496).
      if (state.resuming === true)
        return state.resumeFailure === undefined
          ? settingsExtraT("devices-section.reconnecting")
          : hostFailure(state.resumeFailure);
      return settingsExtraT("devices-section.connected");
    case "connecting":
      // A redial keeps saying why the host is not back, as a session being carried on does (#496, #3084).
      return state.lastFailure === undefined
        ? settingsExtraT("devices-section.connecting")
        : hostFailure(state.lastFailure);
    case "failed":
      return (
        <>
          {hostFailure(state.error)}
          {/* The transport's own words (a close code) only behind a disclosure, for a report (#477, #3439). */}
          <TechnicalDetails
            details={state.error.message}
            label={settingsExtraT("devices-section.the-connection-to-this-host")}
          />
        </>
      );
    case "host-failed":
      return state.failure.message;
    case "unconfigured":
      return settingsExtraT("devices-section.not-paired-yet");
  }
}

function label(icon: ReactNode, text: string, prefix = "") {
  return (
    <span className="flex items-start gap-2 [&_svg:not([data-slot=spinner])]:size-4 [&_svg]:text-muted-foreground">
      {/* One line tall, so the icon centres on the text's first line however many lines the text takes. */}
      <span className="flex h-[1lh] shrink-0 items-center">{icon}</span>
      <span className="min-w-0">
        {prefix}
        {text}
      </span>
    </span>
  );
}

/** What the paired-devices row says above the list: why it is empty, or what revoking does. */
function devicesDescription(view: PairedDevicesView): string {
  switch (view.kind) {
    case "unsupported":
      return "";
    case "asking":
      return settingsExtraT("devices-section.asking-this-computer-s-host");
    case "failed":
      return view.reason;
    case "empty":
      return settingsExtraT("devices-section.no-phone-or-browser-is-paired-with");
    case "listed":
      return settingsExtraT("devices-section.these-devices-reach-this-computer-s-terminals");
  }
}

/**
 * This device, the host it is set up for, — on this computer's own host — the offer that pairs a new device to it and
 * the devices already paired. The list and the revoke come from the shell, which asks the running host over its
 * token-guarded loopback, so a member revokes a lost phone from the computer it was paired to, with no terminal.
 */
function PairedDevicesSection() {
  const st = useSettingsExtraT();
  const state = useConnection();
  const settings = useConnectionSettings();
  const route = hostRouteOf(settings);
  const admission = useAdmission(settings.hostId);
  const roundTrip = useHostRoundTrip(state.phase === "open" ? state.connection : null);
  const paired = usePairedDevices();
  const { view, note } = paired;
  // The host names itself as it answers; that name is kept beside the paired host, so the row still names it once the
  // link drops or the page is loaded again while it is down (#496). The id is only left when no name was ever learned.
  const name = state.phase === "open" ? state.connection.hello.core.name : settings.hostName;
  const host =
    name !== ""
      ? name
      : settings.mode === "relay"
        ? settings.hostId || st("devices-section.no-host")
        : settings.loopbackUrl;

  return (
    <>
      <SettingRow
        title={label(<Monitor aria-hidden />, desktopBridge() === null ? st("devices-section.this-browser") : host)}
        description={
          desktopBridge() !== null
            ? st("devices-section.this-device")
            : state.phase === "open"
              ? admissionText(admission)
              : st("devices-section.not-in-a-mesh")
        }
        control={null}
      />
      <SettingRow
        title={label(
          <Server aria-hidden />,
          host,
          desktopBridge() === null ? st("devices-section.connected-through") : "",
        )}
        description={
          <>
            {describe(state)}
            {state.phase === "open" ? (
              <span className="block text-muted-foreground">
                {sessionPathLabel(state.path, state.directReason)}
                {linkFacts(state.connectMs, roundTrip).map((fact) =>
                  fact.kind === "connect"
                    ? st("devices-section.connected-in-ms", { ms: fact.ms })
                    : st("devices-section.round-trip", { ms: fact.ms }),
                )}
              </span>
            ) : route.label === undefined ? null : (
              <span className="block text-muted-foreground">{route.label}</span>
            )}
          </>
        }
        control={null}
      />
      {/* A connected browser is in its machine's mesh or being added to it; it is not asked to join one (#3069). */}
      {desktopBridge() === null && state.phase !== "open" ? (
        <Button render={<a href="/join" />}>{st("devices-section.join-a-mesh")}</Button>
      ) : null}
      <PairDeviceOffer />
      {view.kind === "unsupported" ? null : (
        <>
          <SettingRow
            title={label(<Laptop aria-hidden />, st("devices-section.other-devices"))}
            description={devicesDescription(view)}
            control={null}
          />
          {view.kind === "listed"
            ? view.devices.map((device) => (
                <SettingRow
                  key={device.id}
                  title={device.name}
                  description={deviceSummary(device)}
                  control={<Button onClick={() => paired.ask(device)}>{st("devices-section.revoke")}</Button>}
                />
              ))
            : null}
          {note === null ? null : (
            <p role="status" className="text-prose text-muted-foreground">
              {note}
            </p>
          )}
        </>
      )}
      <RevokeDeviceDialog paired={paired} />
    </>
  );
}

export function DevicesSection() {
  const mesh = useBrowserMembership();
  return mesh.phase !== "empty" && desktopBridge() === null ? <MembershipDeviceSection /> : <PairedDevicesSection />;
}
