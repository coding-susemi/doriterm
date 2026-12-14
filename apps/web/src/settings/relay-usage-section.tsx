import { settingsExtraT, useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import type { HcConnection } from "@doriface/client";
import { formatBytes, type MeshRelayUsage, relayUsageKindWord } from "@doriface/protocol";
import { Notice, SettingRow } from "@doriface/ui";
import { useConnection } from "../connection/store.ts";
import { type RelayUsageState as UsageState, useRelayUsage } from "../mesh/use-relay-usage.ts";

const both = (count: { readonly received: number; readonly sent: number }): string =>
  settingsExtraT("relay-usage-section.bytes-received-sent", {
    received: formatBytes(count.received),
    sent: formatBytes(count.sent),
  });

const sumOf = (counts: readonly { readonly received: number; readonly sent: number }[]) => ({
  received: counts.reduce((total, count) => total + count.received, 0),
  sent: counts.reduce((total, count) => total + count.sent, 0),
});

const relayHost = (origin: string): string => (URL.canParse(origin) ? new URL(origin).host : origin);

const Detail = ({ children }: { readonly children: string }) => (
  <p className="py-3 text-(length:--settings-row-detail) leading-5 text-pretty text-muted-foreground">{children}</p>
);

export function RelayUsageRows({ usage }: { readonly usage: MeshRelayUsage }) {
  const st = useSettingsExtraT();
  if (usage.days.length === 0)
    return <Detail>{st("relay-usage-section.nothing-has-passed-through-the-relay-yet")}</Detail>;
  const days = sumOf(usage.days);
  return (
    <ul aria-label={st("relay-usage-section.relay-usage")} className="flex flex-col divide-y divide-border">
      <li>
        <SettingRow
          className="border-b-0"
          control={null}
          title={st("relay-usage-section.last-24-hours")}
          description={both(sumOf(usage.quarters))}
        />
      </li>
      {usage.recent.map((row) => (
        <li key={`${row.peer} ${row.kind} ${row.relay}`}>
          <SettingRow
            className="border-b-0"
            control={null}
            title={`${row.name ?? st("relay-usage-section.unknown-device")} · ${relayKindLabel(row.kind)}`}
            description={`${both(row)} · ${relayHost(row.relay)}`}
          />
        </li>
      ))}
      <li>
        <SettingRow
          className="border-b-0"
          control={null}
          title={st("relay-usage-section.last", {
            length: usage.days.length,
            value2: usage.days.length === 1 ? st("relay-usage-section.day") : st("relay-usage-section.days"),
          })}
          description={both(days)}
        />
      </li>
    </ul>
  );
}

/** One of the host's count states: the numbers, or a line saying why there are none. */
export function RelayUsageState({ state }: { readonly state: UsageState }) {
  const st = useSettingsExtraT();
  switch (state.kind) {
    case "counted":
      return <RelayUsageRows usage={state.usage} />;
    case "loading":
      return <Detail>{st("relay-usage-section.reading-this-host-s-count")}</Detail>;
    case "no-uplink":
      return <Detail>{st("relay-usage-section.this-host-keeps-no-relay-uplink-so")}</Detail>;
    case "older-host":
      return <Detail>{st("relay-usage-section.this-host-does-not-count-its-relay")}</Detail>;
  }
}

function HostRelayUsage({ connection }: { readonly connection: HcConnection }) {
  return <RelayUsageState state={useRelayUsage(connection)} />;
}

/**
 * What the connected host passed through the relay, as that host counts it: encrypted bytes only, kept on the host,
 * sent nowhere else.
 */
export function RelayUsageSection() {
  const st = useSettingsExtraT();
  const state = useConnection();
  if (state.phase !== "open")
    return (
      <Notice tone="info" title={st("relay-usage-section.not-connected")}>
        {st("relay-usage-section.connect-to-your-host-to-see-what")}
      </Notice>
    );
  return (
    <>
      <p className="py-3 text-(length:--settings-row-detail) leading-5 text-pretty text-muted-foreground">
        {st("relay-usage-section.the-encrypted-bytes")} {state.connection.hello.core.name}{" "}
        {st("relay-usage-section.passed-through-the-relay-counted-on-that")}
      </p>
      <HostRelayUsage connection={state.connection} />
    </>
  );
}

function relayKindLabel(kind: string): string {
  switch (kind) {
    case "hc":
    case "mesh":
    case "push":
    case "roster":
    case "attached":
    case "restore":
    case "pairing":
    case "handshake":
    case "other":
      return settingsExtraT(`relay-usage-section.kind.${kind}`);
    default:
      return relayUsageKindWord(kind);
  }
}
