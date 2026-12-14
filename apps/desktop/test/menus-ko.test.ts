import { describe, expect, test } from "bun:test";
import { desktopMenuT, resolveDesktopLocale, type Locale } from "@doriface/i18n";
import type { MenuItemConstructorOptions } from "electron";
import { APP_ORIGIN } from "../src/config/origin.ts";
import { ipcHandlers } from "../src/main/ipc-handlers.ts";
import { menuTemplate, type MenuOptions } from "../src/main/menu.ts";
import { noticeText } from "../src/main/notice-text.ts";
import { SHELL_MENU_ACTIONS } from "../src/main/shell-menu.ts";

const noop = (): void => undefined;
const options = (platform: MenuOptions["platform"], more: Partial<MenuOptions> = {}): MenuOptions => ({
  platform,
  openExternal: noop,
  openSettings: noop,
  keys: new Map(),
  runAction: noop,
  ...more,
});

const submenuOf = (item: MenuItemConstructorOptions | undefined): MenuItemConstructorOptions[] =>
  Array.isArray(item?.submenu) ? item.submenu : [];

const collectCustomLabels = (items: readonly MenuItemConstructorOptions[]): string[] => {
  const labels: string[] = [];
  for (const item of items) {
    if (typeof item.label === "string") labels.push(item.label);
    if (Array.isArray(item.submenu)) labels.push(...collectCustomLabels(item.submenu));
  }
  return labels;
};

describe("Todo 16 desktop custom menus and IPC locale sync", () => {
  test("menuTemplate('ko') localizes every custom non-role item while keeping IDs, roles, and accelerators", () => {
    const keys = new Map([
      ["app.palette", "super+shift+p"],
      ["tab.new", "super+t"],
      ["pane.split:right", "super+d"],
      ["pane.go:left", "super+alt+left"],
    ]);
    const koMenu = menuTemplate(
      options("darwin", {
        locale: "ko",
        keys,
        checkForUpdates: noop,
      }),
    );

    const topLabels = koMenu.map((m) => m.label ?? m.role ?? "");
    expect(topLabels).toEqual(["appMenu", "파일", "editMenu", "셸", "보기", "windowMenu", "help"]);

    const appItems = submenuOf(koMenu[0]);
    expect(appItems.find((i) => i.accelerator === "CommandOrControl+,")).toMatchObject({
      label: "설정…",
      registerAccelerator: false,
    });
    expect(appItems.find((i) => i.label === "업데이트 확인…")).toBeDefined();

    const fileItems = submenuOf(koMenu[1]);
    expect(fileItems.map((i) => i.label)).toEqual(["창 닫기"]);

    const shellItems = submenuOf(koMenu[3]);
    expect(shellItems.map((i) => i.label ?? i.type)).toEqual([
      "새 탭",
      "파일 열기",
      "브라우저 열기",
      "탭 이름 변경…",
      "separator",
      "오른쪽 분할",
      "아래 분할",
      "separator",
      "창 선택",
      "창 바꾸기",
      "창 크기 조절",
      "창 크기 균등화",
      "창 확대/축소",
      "separator",
      "창 닫기",
      "탭 닫기",
      "separator",
      "공간 선택",
      "이전 공간",
      "다음 공간",
      "새 공간",
    ]);

    expect(shellItems.find((i) => i.label === "새 탭")).toMatchObject({
      accelerator: "Command+T",
      registerAccelerator: false,
    });
    expect(shellItems.find((i) => i.label === "오른쪽 분할")).toMatchObject({
      accelerator: "Command+D",
      registerAccelerator: false,
    });

    const selectPane = submenuOf(shellItems.find((i) => i.label === "창 선택"));
    expect(selectPane.map((i) => i.label)).toEqual(["왼쪽", "오른쪽", "위", "아래"]);
    expect(selectPane[0]).toMatchObject({ accelerator: "Command+Option+Left" });

    const resizePane = submenuOf(shellItems.find((i) => i.label === "창 크기 조절"));
    expect(resizePane.map((i) => i.label)).toEqual([
      "왼쪽 테두리 이동",
      "오른쪽 테두리 이동",
      "위쪽 테두리 이동",
      "아래쪽 테두리 이동",
    ]);

    const selectSpace = submenuOf(shellItems.find((i) => i.label === "공간 선택"));
    expect(selectSpace.map((i) => i.label)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9"]);

    const viewItems = submenuOf(koMenu[4]);
    expect(viewItems.map((i) => i.label ?? i.role ?? i.type)).toEqual([
      "명령 팔레트…",
      "separator",
      "reload",
      "강제 새로고침",
      "toggleDevTools",
      "separator",
      "기본 글자 크기",
      "글자 크게",
      "글자 작게",
      "separator",
      "togglefullscreen",
    ]);
    expect(viewItems.find((i) => i.id === "font-size-reset")).toMatchObject({
      label: "기본 글자 크기",
      accelerator: "CommandOrControl+0",
    });

    const helpItems = submenuOf(koMenu[6]);
    expect(helpItems.map((i) => i.label)).toEqual(["GitHub에서 Doriterm 보기"]);

    const customLabels = collectCustomLabels(koMenu).filter((l) => !/^[1-9]$/.test(l));
    for (const label of customLabels) {
      expect(label).not.toMatch(/^(New Tab|Split Right|Settings…|Command Palette…|Close Window)$/);
    }
    expect(SHELL_MENU_ACTIONS.size).toBe(34);
    expect(desktopMenuT("menu.dialog.chooseHc", "ko")).toBe("herdr-core의 hc 선택");
  });

  test("unsupported locale 'fr' via IPC safely falls back to 'en' without crashing menu rebuild", async () => {
    const applied: Locale[] = [];
    let rebuilt: MenuItemConstructorOptions[] = [];
    const handlers = ipcHandlers({
      origin: APP_ORIGIN,
      startLocalHost: async () => ({ url: "ws://127.0.0.1:1/v1/hc", token: "t" }),
      restartLocalHost: async () => {},
      pairOffer: async () => ({ state: "none" }),
      pairedDevices: async () => ({ state: "listed", devices: [] }),
      revokeDevice: async () => ({ state: "not-found", devices: [] }),
      mcp: async () => ({ state: "read", enabled: false, clients: [] }),
      openExternal: async () => {},
      setWindowBackground: noop,
      closeWindow: noop,
      runInBackground: () => false,
      setRunInBackground: noop,
      takePairingLink: () => undefined,
      setMenuKeys: noop,
      setLocale: (locale) => {
        applied.push(locale);
        rebuilt = menuTemplate(options("darwin", { locale }));
      },
      systemLanguages: () => ["en-US"],
      chooseHc: async () => undefined,
      takeUpdate: () => null,
      installUpdate: () => false,
      installHc: async () => {
        throw new Error("unused");
      },
      noticesSupported: () => true,
      noticePermission: () => "unknown",
      showNotice: async () => ({ accepted: true }),
      setDirectTarget: () => true,
      forwardDirect: async () => ({ refused: "none" }),
      cancelDirectForward: () => true,
      takeGesture: () => false,
      readClipboard: async () => "",
    });

    const sender = { senderFrame: { url: `${APP_ORIGIN}/` } };
    expect(await handlers.setLocale(sender, "ko")).toBe("ko");
    expect(rebuilt.map((m) => m.label ?? m.role ?? "")).toContain("셸");

    expect(await handlers.setLocale(sender, "fr")).toBe("en");
    expect(applied).toEqual(["ko", "en"]);
    expect(rebuilt.map((m) => m.label ?? m.role ?? "")).toContain("Shell");
    expect(resolveDesktopLocale("fr")).toBe("en");
  });

  test("desktop native noticeText localizes test and context notices in ko", () => {
    expect(noticeText({ kind: "test", terminal: null }, "ko")).toEqual({
      title: "Doriterm",
      body: "이 컴퓨터의 알림이 정상 작동합니다.",
    });
    expect(
      noticeText(
        {
          kind: "permission",
          terminal: "t1",
          context: { machine: "studio", space: "api", agent: "claude", ask: "ls -la" },
        },
        "ko",
      ),
    ).toEqual({
      title: "claude@studio",
      body: "api — 권한 승인 요청 중\n“ls -la”",
    });
  });
});
