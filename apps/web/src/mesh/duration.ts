import type { useDevicesKeysT } from "../i18n/catalogs/devices-keys.ts";
import { formatAge } from "../workspace/model.ts";

export function meshDuration(t: ReturnType<typeof useDevicesKeysT>, since: number, now: number): string {
  const age = formatAge(since, now);
  if (age === "<1m") return t("mesh.duration.short");
  const unit = age.endsWith("d") ? "day" : age.endsWith("h") ? "hour" : "minute";
  return t(`mesh.duration.${unit}`, { count: Number(age.slice(0, -1)) });
}
