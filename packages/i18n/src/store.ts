import {
  DEFAULT_LOCALE_PREFERENCE,
  type Locale,
  type LocalePreference,
  type LocaleStorage,
  normalizeLocalePreference,
  readLocalePreference,
  resolveLocale,
  writeLocalePreference,
} from "./locale.ts";

let currentPreference: LocalePreference = readLocalePreference();
let currentLanguages: readonly string[] | undefined;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getLocalePreference(): LocalePreference {
  return currentPreference;
}

export function getLocale(languages: readonly string[] | undefined = currentLanguages): Locale {
  return resolveLocale(currentPreference, languages);
}

export function setLocalePreference(
  preference: LocalePreference | string | null | undefined,
  storage?: LocaleStorage,
  languages?: readonly string[],
): Locale {
  const next = normalizeLocalePreference(preference);
  const prevLocale = getLocale();
  const changed = next !== currentPreference || languages !== undefined;
  currentPreference = next;
  if (languages !== undefined) currentLanguages = languages;
  writeLocalePreference(next, storage);
  if (changed || getLocale() !== prevLocale) {
    notify();
  }
  return getLocale();
}

export function initLocaleStore(storage?: LocaleStorage, languages?: readonly string[]): Locale {
  currentPreference = readLocalePreference(storage);
  currentLanguages = languages;
  notify();
  return getLocale();
}

export function resetLocaleStore(): void {
  currentPreference = DEFAULT_LOCALE_PREFERENCE;
  currentLanguages = undefined;
  notify();
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
