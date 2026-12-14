import type { Locale } from "@doriface/i18n";
import { devicesKeysT as t } from "../i18n/catalogs/devices-keys.ts";
import { LOG_WARN_RECORDS, MAX_OPEN_RECORDS, MAX_RECORDS } from "@doriface/mesh";

export function logFillingText(records: number | undefined, locale?: Locale): string | undefined {
  if (records === undefined || records <= LOG_WARN_RECORDS || records >= MAX_OPEN_RECORDS) return undefined;
  return t("mesh.logWarn", { records, max: MAX_RECORDS, limit: MAX_OPEN_RECORDS }, locale);
}

export const logFullText = (records: number, locale?: Locale): string =>
  records < MAX_RECORDS ? t("mesh.logFull", { records }, locale) : t("mesh.logMax", { records }, locale);
