import { DEFAULT_LOCALE, type Locale } from "./locale.ts";

export type TranslationParams = Readonly<Record<string, string | number>>;
export type TranslationCatalog = Readonly<Record<string, string>>;

export interface LocaleCatalogBundle<K extends string = string> {
  readonly en: Readonly<Record<K, string>>;
  readonly ko: Readonly<Partial<Record<K, string>>>;
}

export class CatalogParityError extends Error {
  override readonly name = "CatalogParityError";
  readonly key: string;
  readonly expected: readonly string[];
  readonly actual: readonly string[];

  constructor(key: string, message: string, expected: readonly string[] = [], actual: readonly string[] = []) {
    super(`i18n catalog parity error [${key}]: ${message}`);
    this.key = key;
    this.expected = expected;
    this.actual = actual;
  }
}

const PLACEHOLDER = /\{([A-Za-z0-9_]+)(?:,[^{}]+)?\}/gu;

export function extractPlaceholders(template: string): readonly string[] {
  const names = new Set<string>();
  for (const match of template.matchAll(PLACEHOLDER)) {
    const name = match[1];
    if (name !== undefined && name !== "") names.add(name);
  }
  return [...names].toSorted();
}

export function assertCatalogParity<K extends string>(
  enCatalog: Readonly<Record<K, string>>,
  koCatalog: Readonly<Partial<Record<K, string>>>,
): void {
  for (const key of Object.keys(enCatalog) as K[]) {
    const koText = koCatalog[key];
    if (koText === undefined) continue;
    if (koText.trim() === "") {
      throw new CatalogParityError(key, "Korean translation must not be blank");
    }
    const enParams = extractPlaceholders(enCatalog[key]);
    const koParams = extractPlaceholders(koText);
    if (enParams.length !== koParams.length || enParams.some((name, idx) => koParams[idx] !== name)) {
      throw new CatalogParityError(
        key,
        `placeholder mismatch (en=[${enParams.join(", ")}], ko=[${koParams.join(", ")}])`,
        enParams,
        koParams,
      );
    }
  }
}

export function formatMessage(template: string, params?: TranslationParams): string {
  if (params === undefined) return template;
  return template.replace(PLACEHOLDER, (full, name: string) => {
    const value = Object.hasOwn(params, name) ? params[name] : undefined;
    return value === undefined ? full : String(value);
  });
}

export function translate<K extends string>(
  bundle: LocaleCatalogBundle<K>,
  locale: Locale,
  key: K,
  params?: TranslationParams,
): string {
  const localized = locale === DEFAULT_LOCALE ? undefined : bundle.ko[key];
  const template = localized !== undefined && localized !== "" ? localized : bundle.en[key];
  return formatMessage(template, params);
}

export function createTranslator<K extends string>(
  bundle: LocaleCatalogBundle<K>,
  locale: Locale,
): (key: K, params?: TranslationParams) => string {
  return (key, params) => translate(bundle, locale, key, params);
}

export const CORE_CATALOG = {
  en: {
    "locale.label": "Language",
    "locale.system": "System",
    "locale.en": "English",
    "locale.ko": "Korean",
    "greeting.session": "Connected to {name}",
  },
  ko: {
    "locale.label": "언어",
    "locale.system": "시스템",
    "locale.en": "English",
    "locale.ko": "한국어",
    "greeting.session": "{name}에 연결됨",
  },
} as const satisfies LocaleCatalogBundle<
  "locale.label" | "locale.system" | "locale.en" | "locale.ko" | "greeting.session"
>;
