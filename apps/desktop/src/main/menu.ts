import { desktopMenuT, resolveDesktopLocale, type DesktopMenuKey, type Locale } from "@doriface/i18n";
import type { BaseWindow, BrowserWindow, MenuItemConstructorOptions } from "electron";
import type { DesktopPlatform } from "../shared/bridge.ts";
import { actionItem, SHELL_MENU_ACTIONS, shellMenu } from "./shell-menu.ts";

export const REPOSITORY_URL = "https://github.com/sisyphuslabs/doriterm";

const PALETTE = "app.palette";

/** The page's actions whose shortcuts the menus show: the Shell menu's and View's Command Palette. */
export const MENU_ACTIONS: ReadonlySet<string> = new Set([...SHELL_MENU_ACTIONS, PALETTE]);

export interface MenuOptions {
  readonly platform: DesktopPlatform;
  readonly openExternal: (url: string) => void;
  readonly openSettings: () => void;
  /** The page's trigger per Shell menu action, as it last reported them; empty until it has. */
  readonly keys: ReadonlyMap<string, string>;
  readonly runAction: (action: string) => void;
  /** Check for Updates; absent where there is no updater (a checkout or an unpackaged build). */
  readonly checkForUpdates?: (() => void) | undefined;
  readonly locale?: Locale | string | undefined;
}

const MENU_LABEL_KEYS: Readonly<Record<string, DesktopMenuKey>> = {
  "Check for Updates…": "menu.app.checkForUpdates",
  "Settings…": "menu.app.settings",
  File: "menu.file",
  "Close Window": "menu.file.closeWindow",
  View: "menu.view",
  "Command Palette…": "menu.view.commandPalette",
  "Force Reload": "menu.view.forceReload",
  "Default Text Size": "menu.view.defaultTextSize",
  "Bigger Text": "menu.view.biggerText",
  "Smaller Text": "menu.view.smallerText",
  "Doriterm on GitHub": "menu.help.github",
};

function localizeTemplate(items: readonly MenuItemConstructorOptions[], locale: Locale): MenuItemConstructorOptions[] {
  return items.map((entry) => {
    const labelKey = typeof entry.label === "string" ? MENU_LABEL_KEYS[entry.label] : undefined;
    const nextLabel = labelKey === undefined ? entry.label : desktopMenuT(labelKey, locale);
    const nextSubmenu = Array.isArray(entry.submenu) ? localizeTemplate(entry.submenu, locale) : entry.submenu;
    return {
      ...entry,
      ...(nextLabel === undefined ? {} : { label: nextLabel }),
      ...(nextSubmenu === undefined ? {} : { submenu: nextSubmenu }),
    };
  });
}

const updateItem = (check: (() => void) | undefined): MenuItemConstructorOptions[] =>
  check === undefined ? [] : [{ label: "Check for Updates…", click: check }];

/**
 * The macOS app menu in its standard order, with Settings… after About. The page's keymap owns Cmd+, (it also closes
 * Settings), so the item shows the shortcut without registering it and never runs twice for one key press.
 */
function appMenu(openSettings: () => void, check: (() => void) | undefined): MenuItemConstructorOptions {
  return {
    role: "appMenu",
    submenu: [
      { role: "about" },
      ...updateItem(check),
      { type: "separator" },
      { label: "Settings…", accelerator: "CommandOrControl+,", registerAccelerator: false, click: openSettings },
      { type: "separator" },
      { role: "services" },
      { type: "separator" },
      { role: "hide" },
      { role: "hideOthers" },
      { role: "unhide" },
      { type: "separator" },
      { role: "quit" },
    ],
  };
}

/**
 * macOS File menu: Close Window has no key. Cmd+W and Cmd+Shift+W belong to the page, which closes the tab and the
 * focused pane with them as herdr-app does, or Settings, and closes the window only when there is nothing else to close.
 */
const MAC_FILE_MENU: MenuItemConstructorOptions = {
  label: "File",
  submenu: [{ label: "Close Window", click: (_item, window) => window?.close() }],
};

const hasPage = (window: BaseWindow | undefined): window is BrowserWindow =>
  window !== undefined && "webContents" in window;

/**
 * The standard View menu, except that in place of page zoom it sizes the terminal text, as Ghostty and herdr-app do: the
 * items run the page's own text-size actions and show their shortcuts without registering them, since the page's keymap
 * owns those keys. The window itself is never zoomed, so the chrome keeps its size beside the window buttons (#388).
 * Command Palette opens the page's palette and shows the page's current shortcut for it, as the Shell menu's items do.
 */
function viewMenu({ platform, keys, runAction }: MenuOptions): MenuItemConstructorOptions {
  const textItem = (id: string, label: string, accelerator: string, action: string): MenuItemConstructorOptions => ({
    id,
    label,
    accelerator,
    registerAccelerator: false,
    click: () => runAction(action),
  });
  return {
    label: "View",
    submenu: [
      actionItem(platform, keys, runAction)([PALETTE, "Command Palette…"]),
      { type: "separator" },
      { role: "reload" },
      // No key: Cmd+Shift+R (Ctrl+Shift+R) renames the tab in the page (#702), so the menu must not take it first.
      {
        label: "Force Reload",
        click: (_item, window) => {
          if (hasPage(window)) window.webContents.reloadIgnoringCache();
        },
      },
      { role: "toggleDevTools" },
      { type: "separator" },
      textItem("font-size-reset", "Default Text Size", "CommandOrControl+0", "app.zoom_reset"),
      textItem("font-size-increase", "Bigger Text", "CommandOrControl+Plus", "app.zoom_in"),
      textItem("font-size-decrease", "Smaller Text", "CommandOrControl+-", "app.zoom_out"),
      { type: "separator" },
      { role: "togglefullscreen" },
    ],
  };
}

/** Standard roles carry the platform's own labels and keyboard shortcuts. */
export function menuTemplate(options: MenuOptions): MenuItemConstructorOptions[] {
  const locale = resolveDesktopLocale(options.locale);
  const mac = options.platform === "darwin";
  const common: MenuItemConstructorOptions[] = [
    mac ? MAC_FILE_MENU : { role: "fileMenu" },
    { role: "editMenu" },
    shellMenu(options.platform, options.keys, options.runAction, locale),
    viewMenu(options),
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [
        { label: "Doriterm on GitHub", click: () => options.openExternal(REPOSITORY_URL) },
        ...(mac ? [] : updateItem(options.checkForUpdates)),
      ],
    },
  ];
  const raw = mac ? [appMenu(options.openSettings, options.checkForUpdates), ...common] : common;
  return localizeTemplate(raw, locale);
}
