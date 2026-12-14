import type { Locale } from "@doriface/i18n";
import { Move } from "lucide-react";
import { uiT, type UiKey } from "../lib/i18n.ts";
import type { ExtraKey } from "./extra-keys-bar.tsx";

const EXTRA_KEY_NAME_KEYS: Readonly<Record<string, UiKey>> = {
  ctrl: "extraKeys.default.ctrl",
  shift: "extraKeys.default.shift",
  tab: "extraKeys.default.tab",
  esc: "extraKeys.default.esc",
  arrows: "extraKeys.default.arrows",
  shifttab: "extraKeys.default.shifttab",
  interrupt: "extraKeys.default.interrupt",
  "ctrl-r": "extraKeys.default.ctrlR",
  "ctrl-d": "extraKeys.default.ctrlD",
  "ctrl-z": "extraKeys.default.ctrlZ",
  alt: "extraKeys.default.alt",
  tilde: "extraKeys.default.tilde",
  pipe: "extraKeys.default.pipe",
  slash: "extraKeys.default.slash",
  dash: "extraKeys.default.dash",
};

export function extraKeyName(entry: ExtraKey, locale?: Locale): string {
  const key = EXTRA_KEY_NAME_KEYS[entry.id];
  return key === undefined ? entry.name : uiT(key, undefined, locale);
}

/**
 * The row a caller that names no keys draws: the modifiers and editing keys, the arrow pad's key, then the characters a phone
 * keyboard makes awkward. `cmd` is left out on purpose - only a Mac host draws Command, and a Mac caller passes its
 * own row. A fresh phone passes its catalogue's `DEFAULT_KEY_IDS` instead, which orders Alt fifth.
 */
export const DEFAULT_EXTRA_KEYS: readonly ExtraKey[] = [
  { id: "ctrl", label: "ctrl", name: "Control", modifier: true },
  { id: "shift", label: "shift", name: "Shift", modifier: true },
  { id: "tab", label: "tab", name: "Tab" },
  { id: "esc", label: "esc", name: "Escape" },
  { id: "arrows", label: <Move aria-hidden />, name: "Arrow keys" },
  { id: "shifttab", label: "⇧tab", name: "Shift Tab" },
  { id: "interrupt", label: "^C", name: "Control C" },
  { id: "ctrl-r", label: "^R", name: "Control R" },
  { id: "ctrl-d", label: "^D", name: "Control D" },
  { id: "ctrl-z", label: "^Z", name: "Control Z" },
  { id: "alt", label: "alt", name: "Option", modifier: true },
  { id: "tilde", label: "~", name: "Tilde" },
  { id: "pipe", label: "|", name: "Vertical bar" },
  { id: "slash", label: "/", name: "Slash" },
  { id: "dash", label: "-", name: "Hyphen" },
];
