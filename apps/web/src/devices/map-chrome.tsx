import { useDevicesKeysT } from "../i18n/catalogs/devices-keys.ts";
import { Lock } from "lucide-react";
import { RelayLock } from "./map-links.tsx";
import { TONE_KEY, type LinkTone } from "./map-model.ts";

/** The legend: a short sample of each link style on the map now, with its word, then the relay's lock and direct. */
export function MapLegend({
  tones,
  relay,
  direct,
}: {
  readonly tones: readonly LinkTone[];
  readonly relay: boolean;
  readonly direct: boolean;
}) {
  const t = useDevicesKeysT();
  return (
    <ul aria-label={t("devices.legend")} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
      {relay ? (
        <li className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <svg aria-hidden width={14} height={14} viewBox="-7 -7 14 14" className="dmap-legend-line">
            <RelayLock tone="standby" />
          </svg>
          {t("devices.relayLegend")}
        </li>
      ) : null}
      {tones.map((tone) => (
        <li key={tone} className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <svg aria-hidden width={20} height={8} viewBox="0 0 20 8" className="dmap-legend-line">
            <path d="M1 4 L19 4" className="dmap-link" data-tone={tone} />
          </svg>
          {t(TONE_KEY[tone])}
        </li>
      ))}
      {direct ? (
        <li className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <svg aria-hidden width={20} height={8} viewBox="0 0 20 8" className="dmap-legend-line">
            <path d="M1 4 L19 4" className="dmap-link" data-tone="standby" data-path="direct" />
          </svg>
          {t("devices.directLegend")}
        </li>
      ) : null}
    </ul>
  );
}

/** The line over the map: how many machines answer, their terminals, and how each is reached. */
export function MapStats({
  reachable,
  machines,
  terminals,
  sealed,
  direct,
}: {
  readonly reachable: number;
  readonly machines: number;
  readonly terminals: number;
  readonly sealed: number;
  readonly direct: number;
}) {
  const t = useDevicesKeysT();
  return (
    <p
      data-slot="dmap-stats"
      className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground"
    >
      <span>
        <StatCount value={reachable} message={t("devices.reachable", { value: NUMBER_MARK, total: machines })} />
      </span>
      <span>
        <StatCount value={terminals} message={t("devices.mapTerminals", { value: NUMBER_MARK })} />
      </span>
      <span className="inline-flex items-center gap-1">
        <Lock aria-hidden className="size-3" />
        <StatCount value={sealed} message={t("devices.mapSealed", { value: NUMBER_MARK })} />
      </span>
      {direct > 0 ? (
        <span>
          <StatCount value={direct} message={t("devices.mapDirect", { value: NUMBER_MARK })} />
        </span>
      ) : null}
    </p>
  );
}

const NUMBER_MARK = "\uE000";

function StatCount({ value, message }: { readonly value: number; readonly message: string }) {
  const [before, after] = message.split(NUMBER_MARK);
  return (
    <>
      {before}
      <b className="font-semibold text-foreground tabular-nums">{value}</b>
      {after}
    </>
  );
}
