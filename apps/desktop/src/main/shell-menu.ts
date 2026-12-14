import { desktopMenuT, resolveDesktopLocale, type DesktopMenuKey, type Locale } from "@doriface/i18n";
import type { MenuItemConstructorOptions } from "electron";
import type { DesktopPlatform } from "../shared/bridge.ts";

/** The page's actions the Shell menu lists, in its order; a null entry is a separator, a list a submenu. */
const ITEMS: readonly (readonly [string, string] | null | readonly [string, readonly (readonly [string, string])[]])[] =
  [
    ["tab.new", "New Tab"],
    ["app.open_file", "Open File"],
    ["app.open_browser", "Open Browser"],
    ["tab.rename", "Rename Tab…"],
    null,
    ["pane.split:right", "Split Right"],
    ["pane.split:down", "Split Down"],
    null,
    [
      "Select Pane",
      [
        ["pane.go:left", "Left"],
        ["pane.go:right", "Right"],
        ["pane.go:up", "Up"],
        ["pane.go:down", "Down"],
      ],
    ],
    [
      "Swap Pane",
      [
        ["pane.swap:left", "Left"],
        ["pane.swap:right", "Right"],
        ["pane.swap:up", "Up"],
        ["pane.swap:down", "Down"],
      ],
    ],
    [
      "Resize Pane",
      [
        ["pane.resize:left", "Move Edge Left"],
        ["pane.resize:right", "Move Edge Right"],
        ["pane.resize:up", "Move Edge Up"],
        ["pane.resize:down", "Move Edge Down"],
      ],
    ],
    ["pane.equalize", "Equalize Panes"],
    ["pane.zoom", "Zoom Pane"],
    null,
    ["pane.close", "Close Pane"],
    ["tab.close", "Close Tab"],
    null,
    ["Select Space", Array.from({ length: 9 }, (_, index) => [`space.select:${index + 1}`, `${index + 1}`] as const)],
    ["space.prev", "Previous Space"],
    ["space.next", "Next Space"],
    ["space.new", "New Space"],
  ];

export const SHELL_MENU_ACTIONS: ReadonlySet<string> = new Set(
  ITEMS.flatMap((item) => (item === null ? [] : typeof item[1] === "string" ? [item[0]] : item[1].map(([id]) => id))),
);

const KEYS: Readonly<Record<string, string>> = {
  left: "Left",
  right: "Right",
  up: "Up",
  down: "Down",
  enter: "Return",
  tab: "Tab",
  escape: "Escape",
  backspace: "Backspace",
  delete: "Delete",
  insert: "Insert",
  home: "Home",
  end: "End",
  page_up: "PageUp",
  page_down: "PageDown",
  space: "Space",
};

/**
 * A trigger in the page's Ghostty syntax (`super+shift+d`) as an Electron accelerator (`Command+Shift+D`), or
 * undefined when Electron has no name for its key. The menu only shows it: the page's keymap handles the key.
 */
export function acceleratorOf(trigger: string, platform: DesktopPlatform): string | undefined {
  const parts = trigger.split("+");
  const key = parts.at(-1) ?? "";
  const mods = parts.slice(0, -1).map((mod) => {
    if (mod === "super") return platform === "darwin" ? "Command" : "Super";
    if (mod === "ctrl") return "Ctrl";
    if (mod === "alt") return platform === "darwin" ? "Option" : "Alt";
    return mod === "shift" ? "Shift" : undefined;
  });
  const name = KEYS[key] ?? (/^(?:[a-z0-9]|f\d{1,2}|[=\-[\];',./`\\])$/.test(key) ? key.toUpperCase() : undefined);
  if (name === undefined || mods.some((mod) => mod === undefined)) return undefined;
  return [...mods, name].join("+");
}

const SHELL_LABEL_KEYS: Readonly<Record<string, DesktopMenuKey>> = {
  Shell: "menu.shell",
  "Select Pane": "menu.shell.selectPane",
  "Swap Pane": "menu.shell.swapPane",
  "Resize Pane": "menu.shell.resizePane",
  "Select Space": "menu.shell.selectSpace",
  "New Tab": "menu.shell.tab.new",
  "Open File": "menu.shell.app.open_file",
  "Open Browser": "menu.shell.app.open_browser",
  "Rename Tab…": "menu.shell.tab.rename",
  "Split Right": "menu.shell.pane.split:right",
  "Split Down": "menu.shell.pane.split:down",
  Left: "menu.shell.dir.left",
  Right: "menu.shell.dir.right",
  Up: "menu.shell.dir.up",
  Down: "menu.shell.dir.down",
  "Move Edge Left": "menu.shell.resize.left",
  "Move Edge Right": "menu.shell.resize.right",
  "Move Edge Up": "menu.shell.resize.up",
  "Move Edge Down": "menu.shell.resize.down",
  "Equalize Panes": "menu.shell.pane.equalize",
  "Zoom Pane": "menu.shell.pane.zoom",
  "Close Pane": "menu.shell.pane.close",
  "Close Tab": "menu.shell.tab.close",
  "Previous Space": "menu.shell.space.prev",
  "Next Space": "menu.shell.space.next",
  "New Space": "menu.shell.space.new",
  "Command Palette…": "menu.view.commandPalette",
};

export function translateMenuLabel(label: string, locale: Locale): string {
  const key = SHELL_LABEL_KEYS[label];
  return key === undefined ? label : desktopMenuT(key, locale);
}

/** An item that runs the page's action `id` and shows the page's current shortcut for it without registering it. */
export function actionItem(
  platform: DesktopPlatform,
  keys: ReadonlyMap<string, string>,
  run: (action: string) => void,
  locale?: Locale | string,
): (entry: readonly [string, string]) => MenuItemConstructorOptions {
  const resolved = resolveDesktopLocale(locale);
  return ([id, rawLabel]) => {
    const label = translateMenuLabel(rawLabel, resolved);
    const trigger = keys.get(id);
    const accelerator = trigger === undefined ? undefined : acceleratorOf(trigger, platform);
    return accelerator === undefined
      ? { label, click: () => run(id) }
      : { label, accelerator, registerAccelerator: false, click: () => run(id) };
  };
}

/** The Shell menu: what the page can do with tabs and panes, each item showing its current shortcut. */
export function shellMenu(
  platform: DesktopPlatform,
  keys: ReadonlyMap<string, string>,
  run: (action: string) => void,
  locale?: Locale | string,
): MenuItemConstructorOptions {
  const resolved = resolveDesktopLocale(locale);
  const item = actionItem(platform, keys, run, resolved);
  return {
    label: translateMenuLabel("Shell", resolved),
    submenu: ITEMS.map((entry): MenuItemConstructorOptions => {
      if (entry === null) return { type: "separator" };
      const [label, rest] = entry;
      return typeof rest === "string"
        ? item([label, rest])
        : { label: translateMenuLabel(label, resolved), submenu: rest.map(item) };
    }),
  };
}
