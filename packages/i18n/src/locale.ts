export const SUPPORTED_LOCALES = ["en", "ko"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export type LocalePreference = "system" | Locale;

export const DEFAULT_LOCALE: Locale = "en";
export const DEFAULT_LOCALE_PREFERENCE: LocalePreference = "system";
export const LOCALE_STORAGE_KEY = "doriface.locale";

export interface LocaleStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function normalizeLocaleTag(tag: string | null | undefined): Locale | null {
  if (typeof tag !== "string") return null;
  const normalized = tag.trim().toLowerCase().replaceAll("_", "-");
  if (normalized === "") return null;
  const primary = normalized.split("-")[0];
  if (primary === "ko") return "ko";
  if (primary === "en") return "en";
  return null;
}

export function normalizeLocalePreference(value: string | null | undefined): LocalePreference {
  if (typeof value !== "string") return DEFAULT_LOCALE_PREFERENCE;
  const trimmed = value.trim().toLowerCase();
  if (trimmed === "system") return "system";
  return normalizeLocaleTag(trimmed) ?? DEFAULT_LOCALE_PREFERENCE;
}

function browserLanguages(): readonly string[] {
  if (typeof navigator === "undefined") return [];
  const langs = navigator.languages;
  if (Array.isArray(langs) && langs.length > 0) return langs;
  return typeof navigator.language === "string" && navigator.language !== "" ? [navigator.language] : [];
}

export function resolveLocale(
  preference: string | null | undefined = DEFAULT_LOCALE_PREFERENCE,
  languages?: readonly string[],
): Locale {
  const pref = normalizeLocalePreference(preference);
  if (pref !== "system") return pref;
  const candidates = languages ?? browserLanguages();
  for (const tag of candidates) {
    const matched = normalizeLocaleTag(tag);
    if (matched !== null) return matched;
  }
  return DEFAULT_LOCALE;
}

export function intlTag(locale: Locale): string {
  return locale === "ko" ? "ko-KR" : "en-US";
}

function defaultStorage(): LocaleStorage | undefined {
  try {
    return typeof globalThis.localStorage === "undefined" ? undefined : globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function readLocalePreference(storage: LocaleStorage | undefined = defaultStorage()): LocalePreference {
  if (storage === undefined) return DEFAULT_LOCALE_PREFERENCE;
  try {
    return normalizeLocalePreference(storage.getItem(LOCALE_STORAGE_KEY));
  } catch {
    return DEFAULT_LOCALE_PREFERENCE;
  }
}

export function writeLocalePreference(
  preference: LocalePreference,
  storage: LocaleStorage | undefined = defaultStorage(),
): boolean {
  if (storage === undefined) return false;
  try {
    storage.setItem(LOCALE_STORAGE_KEY, preference);
    return true;
  } catch {
    return false;
  }
}
