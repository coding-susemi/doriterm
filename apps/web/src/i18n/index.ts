import {
  assertCatalogParity,
  CORE_CATALOG,
  createTranslator,
  getLocale,
  getLocalePreference,
  initLocaleStore,
  setLocalePreference,
  subscribeLocale,
  translate,
  type Locale,
  type LocaleCatalogBundle,
  type LocalePreference,
  type TranslationParams,
} from "@doriface/i18n";
import { useLocale } from "@doriface/ui";
import { useSyncExternalStore } from "react";
import { setDesktopLocale } from "../desktop/bridge.ts";
import { guardedLocalStorage } from "../storage/guarded.ts";
import { SETTINGS_EN, SETTINGS_KO } from "./catalogs/settings.ts";

const WEB_EN = {
  ...CORE_CATALOG.en,
  ...SETTINGS_EN,
} as const;

export type WebKey = keyof typeof WEB_EN;

const WEB_KO: Readonly<Record<WebKey, string>> = {
  ...CORE_CATALOG.ko,
  ...SETTINGS_KO,
};

assertCatalogParity(WEB_EN, WEB_KO);

export const WEB_CATALOG: LocaleCatalogBundle<WebKey> = {
  en: WEB_EN,
  ko: WEB_KO,
} as const;

export function syncDocumentLocale(locale: Locale = getLocale()): void {
  if (typeof document !== "undefined") {
    document.documentElement.lang = locale;
  }
  setDesktopLocale(locale);
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    navigator.serviceWorker?.controller?.postMessage({ type: "SET_LOCALE", locale });
  }
}

let localeSubscribed = false;

export function initWebLocale(): Locale {
  const locale = initLocaleStore(guardedLocalStorage());
  syncDocumentLocale(locale);
  if (!localeSubscribed) {
    localeSubscribed = true;
    subscribeLocale(() => {
      syncDocumentLocale(getLocale());
    });
  }
  return locale;
}

export function setWebLocalePreference(preference: LocalePreference | string | null | undefined): Locale {
  const next = setLocalePreference(preference, guardedLocalStorage());
  syncDocumentLocale(next);
  return next;
}

const getPrefSnapshot = (): LocalePreference => getLocalePreference();

export function useLocalePreference(): LocalePreference {
  try {
    return useSyncExternalStore(subscribeLocale, getPrefSnapshot, getPrefSnapshot);
  } catch {
    return getPrefSnapshot();
  }
}

export { useLocale as useWebLocale };

export function webT(key: WebKey, params?: TranslationParams, locale: Locale = getLocale()): string {
  return translate(WEB_CATALOG, locale, key, params);
}

export function useWebT(): (key: WebKey, params?: TranslationParams) => string {
  const locale = useLocale();
  return createTranslator(WEB_CATALOG, locale);
}
