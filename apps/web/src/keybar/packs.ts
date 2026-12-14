import type { Locale } from "@doriface/i18n";
import { devicesKeysT as t, type DevicesKeysKey } from "../i18n/catalogs/devices-keys.ts";
/**
 * One key of a pack. Its bytes are fixed rather than looked up, because a pack key is often a chord of several keys
 * (a tmux prefix and its command) that no single built-in key sends.
 */
export interface PackKey {
  readonly id: string;
  readonly label: string;
  readonly name: string;
  readonly bytes: string;
}

/** A set of keys the person adds to the bar as one tab. */
export interface KeyPack {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly keys: readonly PackKey[];
}

/** The person's own pack; its keys come from the settings, not from here. */
export const FAVORITES_PACK_ID = "favorites";

const PACK_KEY_TEXT = new WeakMap<PackKey, { readonly name: DevicesKeysKey; readonly label?: DevicesKeysKey }>();

function packedKey(id: string, label: string, name: DevicesKeysKey, bytes: string, labelKey?: DevicesKeysKey): PackKey {
  const entry: PackKey = {
    id,
    bytes,
    get label() {
      return labelKey === undefined ? label : t(labelKey);
    },
    get name() {
      return t(name, name === "keybar.ctrlLetter" ? { letter: id.slice(-1).toUpperCase() } : undefined);
    },
  };
  PACK_KEY_TEXT.set(entry, labelKey === undefined ? { name } : { name, label: labelKey });
  return entry;
}

export function packKeyName(entry: PackKey, locale?: Locale): string {
  const key = PACK_KEY_TEXT.get(entry)?.name;
  return key === undefined
    ? entry.name
    : t(key, key === "keybar.ctrlLetter" ? { letter: entry.id.slice(-1).toUpperCase() } : undefined, locale);
}

export function packKeyLabel(entry: PackKey, locale?: Locale): string {
  const key = PACK_KEY_TEXT.get(entry)?.label;
  return key === undefined ? entry.label : t(key, undefined, locale);
}

const TMUX_PREFIX = "\u0002";

const NAVIGATION: KeyPack = {
  id: "navigation",
  get name() {
    return t("keybar.pack.navigation");
  },
  get description() {
    return t("keybar.pack.navigation.description");
  },
  keys: [
    packedKey("nav-home", "home", "keybar.key.home", "\u001b[H"),
    packedKey("nav-end", "end", "keybar.key.end", "\u001b[F"),
    packedKey("nav-pageup", "pgup", "keybar.key.pageup", "\u001b[5~"),
    packedKey("nav-pagedown", "pgdn", "keybar.key.pagedown", "\u001b[6~"),
    packedKey("nav-delete", "del", "keybar.key.delete", "\u001b[3~"),
    packedKey("nav-left", "←", "keybar.key.left", "\u001b[D"),
    packedKey("nav-up", "↑", "keybar.key.up", "\u001b[A"),
    packedKey("nav-down", "↓", "keybar.key.down", "\u001b[B"),
    packedKey("nav-right", "→", "keybar.key.right", "\u001b[C"),
  ],
};

const CTRL_CHORDS: KeyPack = {
  id: "ctrl-chords",
  get name() {
    return t("keybar.pack.ctrl-chords");
  },
  get description() {
    return t("keybar.pack.ctrl-chords.description");
  },
  keys: Array.from({ length: 26 }, (_, index) => {
    const letter = String.fromCharCode(0x61 + index);
    return packedKey(`ctrl-${letter}`, `^${letter.toUpperCase()}`, "keybar.ctrlLetter", String.fromCharCode(1 + index));
  }),
};

const TMUX: KeyPack = {
  id: "tmux",
  get name() {
    return t("keybar.pack.tmux");
  },
  get description() {
    return t("keybar.pack.tmux.description");
  },
  keys: [
    packedKey("tmux-prefix", "^B", "keybar.packKey.tmux-prefix", TMUX_PREFIX),
    packedKey("tmux-new", "new", "keybar.packKey.tmux-new", `${TMUX_PREFIX}c`, "keybar.packKey.tmux-new.label"),
    packedKey("tmux-next", "next", "keybar.packKey.tmux-next", `${TMUX_PREFIX}n`, "keybar.packKey.tmux-next.label"),
    packedKey(
      "tmux-previous",
      "prev",
      "keybar.packKey.tmux-previous",
      `${TMUX_PREFIX}p`,
      "keybar.packKey.tmux-previous.label",
    ),
    packedKey("tmux-split", "split", "keybar.packKey.tmux-split", `${TMUX_PREFIX}%`, "keybar.packKey.tmux-split.label"),
    packedKey(
      "tmux-split-down",
      "below",
      "keybar.packKey.tmux-split-down",
      `${TMUX_PREFIX}"`,
      "keybar.packKey.tmux-split-down.label",
    ),
    packedKey("tmux-list", "list", "keybar.packKey.tmux-list", `${TMUX_PREFIX}w`, "keybar.packKey.tmux-list.label"),
    packedKey("tmux-zoom", "zoom", "keybar.packKey.tmux-zoom", `${TMUX_PREFIX}z`, "keybar.packKey.tmux-zoom.label"),
    packedKey(
      "tmux-detach",
      "detach",
      "keybar.packKey.tmux-detach",
      `${TMUX_PREFIX}d`,
      "keybar.packKey.tmux-detach.label",
    ),
  ],
};

const AGENT_KEYS: KeyPack = {
  id: "agent",
  get name() {
    return t("keybar.pack.agent");
  },
  get description() {
    return t("keybar.pack.agent.description");
  },
  keys: [
    packedKey("agent-escape", "esc", "keybar.key.esc", "\u001b"),
    packedKey("agent-shift-tab", "⇧tab", "keybar.key.shifttab", "\u001b[Z"),
    packedKey("agent-interrupt", "^C", "keybar.key.interrupt", "\u0003"),
    packedKey("agent-clear", "^L", "keybar.key.clear", "\u000c"),
    packedKey("agent-exit", "^D", "keybar.key.ctrl-d", "\u0004"),
    packedKey("agent-enter", "⏎", "keybar.packKey.agent-enter", "\r"),
    packedKey("agent-yes", "y", "keybar.key.yes", "y"),
    packedKey("agent-no", "n", "keybar.key.no", "n"),
  ],
};

export const PACKS: readonly KeyPack[] = [NAVIGATION, CTRL_CHORDS, TMUX, AGENT_KEYS];

const BY_ID: ReadonlyMap<string, KeyPack> = new Map(PACKS.map((entry) => [entry.id, entry]));

export function pack(id: string): KeyPack | undefined {
  return BY_ID.get(id);
}

/** Every pack a tab can name, the person's own included. */
export function isPackId(id: string): boolean {
  return id === FAVORITES_PACK_ID || BY_ID.has(id);
}

const PACK_COPY = {
  navigation: "keybar.pack.navigation",
  "ctrl-chords": "keybar.pack.ctrl-chords",
  tmux: "keybar.pack.tmux",
  agent: "keybar.pack.agent",
} as const;

function packCopyKey(entry: KeyPack): (typeof PACK_COPY)[keyof typeof PACK_COPY] | undefined {
  return Object.hasOwn(PACK_COPY, entry.id) ? PACK_COPY[entry.id as keyof typeof PACK_COPY] : undefined;
}

export function packName(entry: KeyPack, locale?: Locale): string {
  const key = packCopyKey(entry);
  return key === undefined ? entry.name : t(key, undefined, locale);
}

export function packDescription(entry: KeyPack, locale?: Locale): string {
  const key = packCopyKey(entry);
  return key === undefined ? entry.description : t(`${key}.description`, undefined, locale);
}
