import { getLocale, type Locale } from "@doriface/i18n";
import { settingsExtraT, type SettingsExtraKey } from "../i18n/catalogs/settings-extra.ts";
import { CURSOR_COLOR_COPY } from "./keys-cursor-colors.ts";
import { SPACING_BEHAVIOR_COPY } from "./keys-spacing-behavior.ts";
import { LIVE, unsupported, type KeyDef } from "./schema.ts";

const TEXT = { type: "text" } as const;
const METRIC = { type: "metric" } as const;
const BOOL = { type: "bool" } as const;

export const FONT_KEYS: readonly KeyDef[] = [
  {
    key: "font-family",
    group: "font",
    kind: TEXT,
    repeatable: true,
    defaults: [],
    description: "Font families in order; repeat for fallbacks. An empty value clears the list.",
    support: LIVE,
  },
  ...(["bold", "italic", "bold-italic"] as const).map((style): KeyDef => ({
    key: `font-family-${style}`,
    group: "font",
    kind: TEXT,
    repeatable: true,
    defaults: [],
    description: `Families for ${style.replace("-", " ")} text; unset uses font-family.`,
    support: LIVE,
  })),
  {
    key: "font-size",
    group: "font",
    kind: { type: "number", min: 4, max: 72, step: 0.5 },
    repeatable: false,
    defaults: ["13"],
    description: "Font size in points.",
    support: LIVE,
  },
  {
    key: "font-feature",
    group: "font",
    kind: { type: "feature" },
    repeatable: true,
    defaults: [],
    description: "OpenType features, e.g. -calt to turn programming ligatures off, or -calt, -liga, -dlig.",
    support: LIVE,
  },
  {
    key: "font-variation",
    group: "font",
    kind: { type: "variation" },
    repeatable: true,
    defaults: [],
    description: "Variable font axes as id=value, e.g. wght=500.",
    support: LIVE,
  },
  {
    key: "font-thicken",
    group: "font",
    kind: BOOL,
    repeatable: false,
    defaults: ["false"],
    description: "Draw glyphs with a thicker stroke (a hairline text stroke in the browser).",
    support: LIVE,
  },
  {
    key: "adjust-cell-height",
    group: "font",
    kind: METRIC,
    repeatable: false,
    defaults: [""],
    description: "Add pixels or a percentage to the cell height; text stays centered.",
    support: LIVE,
  },
  {
    key: "adjust-cell-width",
    group: "font",
    kind: METRIC,
    repeatable: false,
    defaults: [""],
    description: "Add pixels or a percentage to the cell width.",
    support: LIVE,
  },
  {
    key: "adjust-font-baseline",
    group: "font",
    kind: METRIC,
    repeatable: false,
    defaults: [""],
    description: "Move the text baseline up (positive) or down.",
    support: unsupported("The DOM renderer centers text by line height and has no baseline offset."),
  },
];

const FONT_COPY = {
  "font-family": {
    description: "ghostty.font-family.description",
  },
  "font-size": {
    description: "ghostty.font-size.description",
  },
  "font-feature": {
    description: "ghostty.font-feature.description",
  },
  "font-variation": {
    description: "ghostty.font-variation.description",
  },
  "font-thicken": {
    description: "ghostty.font-thicken.description",
  },
  "adjust-cell-height": {
    description: "ghostty.adjust-cell-height.description",
  },
  "adjust-cell-width": {
    description: "ghostty.adjust-cell-width.description",
  },
  "adjust-font-baseline": {
    description: "ghostty.adjust-font-baseline.description",
    reason: "ghostty.adjust-font-baseline.reason",
  },
  "font-family-bold": {
    description: "ghostty.font-family-bold.description",
  },
  "font-family-italic": {
    description: "ghostty.font-family-italic.description",
  },
  "font-family-bold-italic": {
    description: "ghostty.font-family-bold-italic.description",
  },
} as const satisfies Readonly<
  Record<string, Readonly<Partial<Record<"label" | "description" | "reason", SettingsExtraKey>>>>
>;

// Keep KEY definitions in English for Ghostty consumers and the static settings inventory.
const COPY: Readonly<
  Partial<Record<string, Readonly<Partial<Record<"label" | "description" | "reason", SettingsExtraKey>>>>>
> = {
  ...FONT_COPY,
  ...CURSOR_COLOR_COPY,
  ...SPACING_BEHAVIOR_COPY,
};

export function keyLabel(def: KeyDef, locale: Locale = getLocale()): string {
  const id = COPY[def.key]?.label;
  return id === undefined ? (def.label ?? def.key) : settingsExtraT(id, undefined, locale);
}

export function keyDescription(def: KeyDef, locale: Locale = getLocale()): string {
  const id = COPY[def.key]?.description;
  return id === undefined ? def.description : settingsExtraT(id, undefined, locale);
}

export function keySupportReason(def: KeyDef, locale: Locale = getLocale()): string {
  if (def.support.level !== "unsupported") return "";
  const id = COPY[def.key]?.reason;
  return id === undefined ? def.support.reason : settingsExtraT(id, undefined, locale);
}
