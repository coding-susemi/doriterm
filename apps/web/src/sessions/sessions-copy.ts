import { formatAge } from "../workspace/model.ts";
import { panelsRuntimeT } from "../i18n/catalogs/panels-runtime.ts";

/** The compact age units shared by the Sessions and connection status rows. */
export function localizedAge(age: string): string {
  if (age === "<1m") return panelsRuntimeT("sessions-copy.under-minute");
  const amount = age.slice(0, -1);
  switch (age.at(-1)) {
    case "m":
      return panelsRuntimeT("sessions-copy.minutes", { amount });
    case "h":
      return panelsRuntimeT("sessions-copy.hours", { amount });
    case "d":
      return panelsRuntimeT("sessions-copy.days", { amount });
    default:
      return age;
  }
}

export function restartedAgo(sinceMs: number, nowMs: number): string {
  const age = formatAge(sinceMs, nowMs);
  return age === "<1m"
    ? panelsRuntimeT("sessions-copy.just-now")
    : panelsRuntimeT("sessions-copy.age-ago", { age: localizedAge(age) });
}
