import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertCatalogParity,
  CatalogParityError,
  CORE_CATALOG,
  createTranslator,
  DEFAULT_LOCALE_PREFERENCE,
  formatBytes,
  formatDateTime,
  formatNumber,
  formatRelativeFromNow,
  formatRelativeTime,
  getLocale,
  getLocalePreference,
  initLocaleStore,
  LOCALE_STORAGE_KEY,
  readLocalePreference,
  resetLocaleStore,
  resolveLocale,
  setLocalePreference,
  subscribeLocale,
  translate,
  writeLocalePreference,
  type LocaleStorage,
} from "./index.ts";

describe("locale resolution and storage safety", () => {
  test("resolves system ko-KR -> ko and falls back to en for unsupported tags", () => {
    expect(resolveLocale("system", ["ko-KR", "en-US"])).toBe("ko");
    expect(resolveLocale("system", ["ko_KR"])).toBe("ko");
    expect(resolveLocale("system", ["fr-FR", "ko-KR"])).toBe("ko");
    expect(resolveLocale("system", ["ja-JP", "en-US"])).toBe("en");
    expect(resolveLocale("system", [])).toBe("en");
    expect(resolveLocale("en", ["ko-KR"])).toBe("en");
    expect(resolveLocale("ko", ["en-US"])).toBe("ko");
  });

  test("degrades safely when localStorage throws SecurityError or QuotaExceededError", () => {
    const deniedStorage: LocaleStorage = {
      getItem: () => {
        throw new DOMException("blocked", "SecurityError");
      },
      setItem: () => {
        throw new DOMException("blocked", "SecurityError");
      },
    };
    expect(readLocalePreference(deniedStorage)).toBe(DEFAULT_LOCALE_PREFERENCE);
    expect(writeLocalePreference("ko", deniedStorage)).toBe(false);

    const store = new Map<string, string>();
    const okStorage: LocaleStorage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
    };
    expect(writeLocalePreference("ko", okStorage)).toBe(true);
    expect(store.get(LOCALE_STORAGE_KEY)).toBe("ko");
    expect(readLocalePreference(okStorage)).toBe("ko");
  });
});

describe("catalog fallback and placeholder parity", () => {
  test("falls back to English for missing Korean keys and formats placeholders", () => {
    const bundle = {
      en: {
        ready: "Ready for {name}",
        onlyEn: "Host {host} offline",
      },
      ko: {
        ready: "{name} 준비 완료",
      },
    } as const;
    assertCatalogParity(bundle.en, bundle.ko);
    assertCatalogParity(CORE_CATALOG.en, CORE_CATALOG.ko);

    const tKo = createTranslator(bundle, "ko");
    expect(tKo("ready", { name: "Dori" })).toBe("Dori 준비 완료");
    expect(tKo("onlyEn", { host: "box-1" })).toBe("Host box-1 offline");
    expect(translate(CORE_CATALOG, "ko", "greeting.session", { name: "susemi" })).toBe("susemi에 연결됨");
  });

  test("assertCatalogParity throws CatalogParityError when placeholder {name} is dropped or mismatched", () => {
    expect(() => assertCatalogParity({ greet: "Hello {name}" }, { greet: "안녕하세요" })).toThrow(CatalogParityError);

    expect(() => assertCatalogParity({ greet: "Hello {name}" }, { greet: "   " })).toThrow(CatalogParityError);
  });
});

describe("Intl wrappers and UI font token invariants", () => {
  test("formats numbers, bytes, dates, and relative times in Korean and English", () => {
    expect(formatNumber(12345, "ko")).toBe("12,345");
    expect(formatBytes(2048, "ko")).toBe("2 KB");
    const relKo = formatRelativeTime(-2, "minute", "ko");
    expect(relKo).toContain("분");
    expect(formatRelativeFromNow(0, 120_000, "ko")).toBe(relKo);
    expect(formatDateTime(Date.UTC(2026, 11, 14, 0, 0, 0), "ko", { timeZone: "UTC", year: "numeric" })).toContain(
      "2026",
    );
  });

  test("tokens.css adds Korean fallbacks to --font-ui while leaving --font-term untouched", () => {
    const css = readFileSync(join(import.meta.dir, "../../ui/src/styles/tokens.css"), "utf8");
    const uiMatch = /--font-ui:\s*([^;]+);/u.exec(css);
    const termMatch = /--font-term:\s*([^;]+);/u.exec(css);
    expect(uiMatch?.[1]).toContain("Noto Sans KR");
    expect(uiMatch?.[1]).toContain("Malgun Gothic");
    expect(uiMatch?.[1]).toContain("Apple SD Gothic Neo");
    expect(termMatch?.[1]).toContain('"JetBrains Mono Variable"');
    expect(termMatch?.[1]).not.toContain("Pretendard");
  });
});

describe("reactive locale store", () => {
  test("notifies subscribers and resolves locale changes through storage", () => {
    const store = new Map<string, string>();
    const storage: LocaleStorage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
    };
    let notifications = 0;
    const unsubscribe = subscribeLocale(() => {
      notifications += 1;
    });
    try {
      resetLocaleStore();
      expect(getLocalePreference()).toBe("system");
      expect(setLocalePreference("ko", storage)).toBe("ko");
      expect(getLocalePreference()).toBe("ko");
      expect(getLocale()).toBe("ko");
      expect(store.get(LOCALE_STORAGE_KEY)).toBe("ko");

      expect(setLocalePreference("system", storage, ["en-US"])).toBe("en");
      expect(initLocaleStore(storage, ["ko-KR"])).toBe("ko");
      expect(setLocalePreference("fr", storage, ["en-US"])).toBe("en");
      expect(getLocalePreference()).toBe("system");
      expect(notifications).toBeGreaterThanOrEqual(4);
    } finally {
      unsubscribe();
      resetLocaleStore();
    }
  });
});
