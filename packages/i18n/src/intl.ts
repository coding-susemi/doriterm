import { intlTag, type Locale } from "./locale.ts";

export type RelativeUnit = Intl.RelativeTimeFormatUnit;

export function formatNumber(value: number, locale: Locale, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(intlTag(locale), options).format(value);
}

export function formatBytes(bytes: number, locale: Locale): string {
  const safe = Number.isFinite(bytes) && bytes >= 0 ? bytes : 0;
  const units = ["B", "KB", "MB", "GB", "TB"] as const;
  let value = safe;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const formatted = formatNumber(value, locale, { maximumFractionDigits: idx === 0 ? 0 : 1 });
  return `${formatted} ${units[idx]}`;
}

export function formatDateTime(
  value: Date | number | string,
  locale: Locale,
  options?: Intl.DateTimeFormatOptions,
): string {
  const date = value instanceof Date ? value : new Date(value);
  return new Intl.DateTimeFormat(intlTag(locale), options).format(date);
}

export function formatRelativeTime(
  value: number,
  unit: RelativeUnit,
  locale: Locale,
  options: Intl.RelativeTimeFormatOptions = { numeric: "auto" },
): string {
  return new Intl.RelativeTimeFormat(intlTag(locale), options).format(value, unit);
}

export function formatRelativeFromNow(
  targetMs: number,
  nowMs: number,
  locale: Locale,
  options: Intl.RelativeTimeFormatOptions = { numeric: "auto" },
): string {
  const diffSec = Math.round((targetMs - nowMs) / 1000);
  const abs = Math.abs(diffSec);
  if (abs < 60) return formatRelativeTime(diffSec, "second", locale, options);
  const diffMin = Math.round(diffSec / 60);
  if (Math.abs(diffMin) < 60) return formatRelativeTime(diffMin, "minute", locale, options);
  const diffHr = Math.round(diffMin / 60);
  if (Math.abs(diffHr) < 24) return formatRelativeTime(diffHr, "hour", locale, options);
  return formatRelativeTime(Math.round(diffHr / 24), "day", locale, options);
}
