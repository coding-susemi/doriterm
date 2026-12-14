import type { SettingsExtraKey } from "../i18n/catalogs/settings-extra.ts";
import { LIVE, NEW_TERMINALS, unsupported, type KeyDef } from "./schema.ts";

const BOOL = { type: "bool" } as const;

export const SPACING_KEYS: readonly KeyDef[] = [
  ...(["x", "y"] as const).map((axis): KeyDef => ({
    key: `window-padding-${axis}`,
    group: "spacing",
    kind: { type: "padding" },
    repeatable: false,
    defaults: ["2"],
    description: `Padding in pixels on the ${axis === "x" ? "left and right" : "top and bottom"}; two values set each side.`,
    support: LIVE,
  })),
  {
    key: "window-padding-balance",
    group: "spacing",
    kind: BOOL,
    repeatable: false,
    defaults: ["false"],
    description: "Spread leftover space evenly around the grid.",
    support: unsupported("The renderer fills from the top left and does not redistribute leftover space."),
  },
  {
    key: "unfocused-split-opacity",
    group: "spacing",
    kind: { type: "number", min: 0.15, max: 1, step: 0.05 },
    repeatable: false,
    defaults: ["0.7"],
    description: "Opacity of split panes that are not focused.",
    support: LIVE,
  },
];

export const SPACING_BEHAVIOR_COPY = {
  "window-padding-balance": {
    description: "ghostty.window-padding-balance.description",
    reason: "ghostty.window-padding-balance.reason",
  },
  "unfocused-split-opacity": {
    description: "ghostty.unfocused-split-opacity.description",
  },
  "mouse-scroll-multiplier": {
    label: "ghostty.mouse-scroll-multiplier.label",
    description: "ghostty.mouse-scroll-multiplier.description",
  },
  "scrollback-limit": {
    description: "ghostty.scrollback-limit.description",
  },
  "copy-on-select": {
    label: "ghostty.copy-on-select.label",
    description: "ghostty.copy-on-select.description",
  },
  "mouse-hide-while-typing": {
    description: "ghostty.mouse-hide-while-typing.description",
  },
  "link-url": {
    description: "ghostty.link-url.description",
    reason: "ghostty.link-url.reason",
  },
  "clipboard-paste-protection": {
    description: "ghostty.clipboard-paste-protection.description",
  },
  "clipboard-trim-trailing-spaces": {
    description: "ghostty.clipboard-trim-trailing-spaces.description",
  },
  "confirm-close-surface": {
    description: "ghostty.confirm-close-surface.description",
  },
  "window-padding-x": {
    description: "ghostty.window-padding-x.description",
  },
  "window-padding-y": {
    description: "ghostty.window-padding-y.description",
  },
} as const satisfies Readonly<
  Record<string, Readonly<Partial<Record<"label" | "description" | "reason", SettingsExtraKey>>>>
>;

export const BEHAVIOR_KEYS: readonly KeyDef[] = [
  {
    key: "mouse-scroll-multiplier",
    label: "Scroll sensitivity",
    group: "behavior",
    kind: { type: "number", min: 0.25, max: 5, step: 0.25 },
    repeatable: false,
    defaults: ["1"],
    description:
      "How far the mouse wheel or trackpad moves through terminal history, and how many wheel steps a program that reads the mouse receives. 1 keeps the usual speed.",
    support: LIVE,
  },
  {
    key: "scrollback-limit",
    group: "behavior",
    kind: { type: "integer", min: 0, max: 4_000_000_000 },
    repeatable: false,
    defaults: ["10000000"],
    description: "Scrollback size in bytes, per terminal.",
    support: NEW_TERMINALS,
  },
  {
    key: "copy-on-select",
    label: "Copy on selection",
    group: "behavior",
    kind: { type: "enum", values: ["true", "false", "clipboard"] },
    repeatable: false,
    defaults: ["false"],
    description: "Copy exactly the selected text to the clipboard when the mouse button is released. Off by default.",
    support: LIVE,
  },
  {
    key: "mouse-hide-while-typing",
    group: "behavior",
    kind: BOOL,
    repeatable: false,
    defaults: ["false"],
    description: "Hide the pointer while typing until the mouse moves.",
    support: LIVE,
  },
  {
    key: "link-url",
    group: "behavior",
    kind: BOOL,
    repeatable: false,
    defaults: ["true"],
    description: "Detect plain URLs in output and make them clickable.",
    support: unsupported("The renderer opens OSC 8 hyperlinks only; plain URL matching is not available."),
  },
  {
    key: "clipboard-paste-protection",
    group: "behavior",
    kind: BOOL,
    repeatable: false,
    defaults: ["true"],
    description: "Ask before pasting text that would run commands (several lines without bracketed paste).",
    support: LIVE,
  },
  {
    key: "clipboard-trim-trailing-spaces",
    group: "behavior",
    kind: BOOL,
    repeatable: false,
    defaults: ["true"],
    description: "Leave out the spaces at the end of each copied line and the blank rows after the last text.",
    support: LIVE,
  },
  {
    key: "confirm-close-surface",
    group: "behavior",
    kind: { type: "enum", values: ["true", "false", "always"] },
    repeatable: false,
    defaults: ["true"],
    description: "Ask before closing a pane or tab with a program running in it (always: every time; false: never).",
    support: LIVE,
  },
];
