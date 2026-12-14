import type { Locale } from "@doriface/i18n";
import { devicesKeysT as t, type DevicesKeysKey } from "../i18n/catalogs/devices-keys.ts";
import type { HostPlatform } from "../terminal/keys.ts";

/** A glyph the bar draws in place of a label: the four arrows, the arrow pad's key, and Paste. */
export type BarIcon = "left" | "right" | "up" | "down" | "pad" | "paste";

/**
 * One key the person can put in the phone's keys bar. The bytes it sends live in the terminal's own map
 * (`terminal/keys.ts`), so a key here and a key the bar sends can never disagree; a modifier sends nothing and latches
 * the next key instead.
 */
export interface SpecialKey {
  readonly id: string;
  readonly label: string;
  /** Spoken name, e.g. "Escape". */
  readonly name: string;
  /** The glyph drawn in place of the label, or null to draw the label. */
  readonly icon: BarIcon | null;
  /** A key only a Mac host's terminal understands, hidden where the host is not one. */
  readonly macOnly: boolean;
}

const names = new WeakMap<SpecialKey, DevicesKeysKey>();

const key = (
  id: string,
  label: string,
  name: DevicesKeysKey,
  icon: BarIcon | null = null,
  macOnly = false,
): SpecialKey => {
  const entry: SpecialKey = {
    id,
    get label() {
      return icon === "pad" || icon === "paste"
        ? t(icon === "pad" ? "keybar.label.arrows" : "keybar.key.paste")
        : label;
    },
    get name() {
      return t(name);
    },
    icon,
    macOnly,
  };
  names.set(entry, name);
  return entry;
};

export function specialKeyName(entry: SpecialKey, locale?: Locale): string {
  const name = names.get(entry);
  return name === undefined ? entry.name : t(name, undefined, locale);
}

export function specialKeyLabel(entry: SpecialKey, locale?: Locale): string {
  if (entry.icon === "pad") return t("keybar.label.arrows", undefined, locale);
  if (entry.icon === "paste") return t("keybar.key.paste", undefined, locale);
  return entry.label;
}

/**
 * Everything the person can add to the bar, in the order the settings list offers them: the modifiers, the editing
 * keys, the arrows, then the characters a phone keyboard makes awkward. The four characters behind the bar's old swipe
 * are ordinary keys here, so a person who wants them first can have them first.
 */
export const SPECIAL_KEYS: readonly SpecialKey[] = [
  key("ctrl", "ctrl", "keybar.key.ctrl"),
  key("cmd", "cmd", "keybar.key.cmd", null, true),
  key("shift", "shift", "keybar.key.shift"),
  key("alt", "alt", "keybar.key.alt"),
  key("tab", "tab", "keybar.key.tab"),
  key("esc", "esc", "keybar.key.esc"),
  key("shifttab", "⇧tab", "keybar.key.shifttab"),
  key("interrupt", "^C", "keybar.key.interrupt"),
  key("ctrl-r", "^R", "keybar.key.ctrl-r"),
  key("ctrl-d", "^D", "keybar.key.ctrl-d"),
  key("ctrl-z", "^Z", "keybar.key.ctrl-z"),
  key("enter", "⏎", "keybar.key.enter"),
  key("backspace", "⌫", "keybar.key.backspace"),
  key("clear", "^L", "keybar.key.clear"),
  key("arrows", "arrows", "keybar.key.arrows", "pad"),
  key("paste", "Paste", "keybar.key.paste", "paste"),
  key("left", "←", "keybar.key.left", "left"),
  key("up", "↑", "keybar.key.up", "up"),
  key("down", "↓", "keybar.key.down", "down"),
  key("right", "→", "keybar.key.right", "right"),
  key("home", "home", "keybar.key.home"),
  key("end", "end", "keybar.key.end"),
  key("pageup", "pgup", "keybar.key.pageup"),
  key("pagedown", "pgdn", "keybar.key.pagedown"),
  key("delete", "del", "keybar.key.delete"),
  key("tilde", "~", "keybar.key.tilde"),
  key("pipe", "|", "keybar.key.pipe"),
  key("slash", "/", "keybar.key.slash"),
  key("dash", "-", "keybar.key.dash"),
];

const BY_ID: ReadonlyMap<string, SpecialKey> = new Map(SPECIAL_KEYS.map((entry) => [entry.id, entry]));

export function specialKey(id: string): SpecialKey | undefined {
  return BY_ID.get(id);
}

/** A key in words where Settings lists it: its label, or its name where the bar draws a control (Arrow keys, Paste). */
export const keyText = (entry: Pick<SpecialKey, "label" | "name" | "icon">, locale?: Locale): string =>
  entry.icon === "pad"
    ? t("keybar.key.arrows", undefined, locale)
    : entry.icon === "paste"
      ? t("keybar.key.paste", undefined, locale)
      : entry.label;

/** The keys this host's bar can show: a Mac-only key is offered where the terminal's host is a Mac. */
export function specialKeysOn(host: HostPlatform): readonly SpecialKey[] {
  return host === "mac" ? SPECIAL_KEYS : SPECIAL_KEYS.filter((entry) => !entry.macOnly);
}

/** The arrow pad's key: a place in the row like any key, but a tap opens the pad over it instead of sending bytes. */
export const PAD_KEY_ID = "arrows";

/** Paste's key: a place in the row like the pad's, and a tap pastes the clipboard instead of sending bytes. */
export const PASTE_KEY_ID = "paste";

/**
 * The keys the bar carries before the person changes anything, as Q's approved mockup P8 draws the bar (#3185): Escape,
 * Control and Tab, the two control chords a shell answers most (interrupt, end of input), the arrow pad, Paste, then
 * the two characters a phone keyboard hides deepest. Everything else is one tap away under Add keys.
 */
export const DEFAULT_KEY_IDS: readonly string[] = [
  "esc",
  "ctrl",
  "tab",
  "interrupt",
  "ctrl-d",
  PAD_KEY_ID,
  PASTE_KEY_ID,
  "pipe",
  "tilde",
];

/**
 * A touch tablet's bar before the person changes anything, as the design photo draws it (#3319): the phone's keys with
 * Option, Control Z and Control L, then the arrow pad, Paste and the four characters.
 */
export const TABLET_DEFAULT_KEY_IDS: readonly string[] = [
  "esc",
  "ctrl",
  "alt",
  "tab",
  "interrupt",
  "ctrl-d",
  "ctrl-z",
  "clear",
  PAD_KEY_ID,
  PASTE_KEY_ID,
  "pipe",
  "tilde",
  "slash",
  "dash",
];

/** The version-2 default: a stored version-2 row equal to it was never customized, so it takes today's. */
export const VERSION_2_DEFAULT_KEY_IDS: readonly string[] = [
  "ctrl",
  "cmd",
  "shift",
  "tab",
  "esc",
  PAD_KEY_ID,
  "shifttab",
  "interrupt",
  "ctrl-r",
  "ctrl-d",
  "ctrl-z",
  "alt",
  "tilde",
  "pipe",
  "slash",
  "dash",
];

/** The first stored model's default (#785), and the same row with Alt after Tab (#789), before Enter joined it (#1554). */
const FIRST_DEFAULT_KEY_IDS: readonly string[] = [
  "ctrl",
  "cmd",
  "shift",
  "alt",
  "tab",
  "esc",
  "interrupt",
  "left",
  "up",
  "down",
  "right",
  "tilde",
  "pipe",
  "slash",
  "dash",
];
const ALT_AFTER_TAB_DEFAULT_KEY_IDS: readonly string[] = [
  "ctrl",
  "cmd",
  "shift",
  "tab",
  "alt",
  "esc",
  "interrupt",
  "left",
  "up",
  "down",
  "right",
  "tilde",
  "pipe",
  "slash",
  "dash",
];

/** The default before the scrolling strip: a stored row equal to it was never customized, so it takes today's. */
export const PREVIOUS_DEFAULT_KEY_IDS: readonly string[] = [
  "ctrl",
  "cmd",
  "shift",
  "tab",
  "alt",
  "esc",
  "interrupt",
  "enter",
  "left",
  "up",
  "down",
  "right",
  "tilde",
  "pipe",
  "slash",
  "dash",
];

/**
 * Every row a release shipped as its default before today's: a stored row equal to one was never customized, whichever
 * version a bundle saved it under, so it takes today's default (#3312).
 */
export const RETIRED_DEFAULT_KEY_ROWS: readonly (readonly string[])[] = [
  FIRST_DEFAULT_KEY_IDS,
  ALT_AFTER_TAB_DEFAULT_KEY_IDS,
  PREVIOUS_DEFAULT_KEY_IDS,
  VERSION_2_DEFAULT_KEY_IDS,
];
