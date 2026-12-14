import {
  assertCatalogParity,
  createTranslator,
  getLocale,
  translate,
  type Locale,
  type LocaleCatalogBundle,
  type TranslationParams,
} from "@doriface/i18n";
import { useLocale } from "@doriface/ui";

export interface DomainTranslator<K extends string> {
  readonly bundle: LocaleCatalogBundle<K>;
  readonly t: (key: K, params?: TranslationParams, locale?: Locale) => string;
  readonly useT: () => (key: K, params?: TranslationParams) => string;
}

export function createDomainI18n<K extends string>(
  en: Readonly<Record<K, string>>,
  ko: Readonly<Record<K, string>>,
): DomainTranslator<K> {
  assertCatalogParity(en, ko);
  const bundle: LocaleCatalogBundle<K> = { en, ko };
  return {
    bundle,
    t: (key, params, locale = getLocale()) => translate(bundle, locale, key, params),
    useT: () => createTranslator(bundle, useLocale()),
  };
}
