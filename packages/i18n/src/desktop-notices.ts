import { assertCatalogParity, translate, type LocaleCatalogBundle, type TranslationParams } from "./catalog.ts";
import { DEFAULT_LOCALE, normalizeLocaleTag, type Locale } from "./locale.ts";

export function resolveDesktopLocale(
  candidate: string | null | undefined,
  systemLanguages?: readonly string[],
): Locale {
  if (typeof candidate === "string") {
    const trimmed = candidate.trim().toLowerCase();
    if (trimmed === "system") {
      for (const tag of systemLanguages ?? []) {
        const matched = normalizeLocaleTag(tag);
        if (matched !== null) return matched;
      }
      return DEFAULT_LOCALE;
    }
    return normalizeLocaleTag(trimmed) ?? DEFAULT_LOCALE;
  }
  return DEFAULT_LOCALE;
}

const DESKTOP_MENU_EN = {
  "menu.app.checkForUpdates": "Check for Updates…",
  "menu.app.settings": "Settings…",
  "menu.file": "File",
  "menu.file.closeWindow": "Close Window",
  "menu.view": "View",
  "menu.view.commandPalette": "Command Palette…",
  "menu.view.forceReload": "Force Reload",
  "menu.view.defaultTextSize": "Default Text Size",
  "menu.view.biggerText": "Bigger Text",
  "menu.view.smallerText": "Smaller Text",
  "menu.help.github": "Doriterm on GitHub",
  "menu.shell": "Shell",
  "menu.shell.tab.new": "New Tab",
  "menu.shell.app.open_file": "Open File",
  "menu.shell.app.open_browser": "Open Browser",
  "menu.shell.tab.rename": "Rename Tab…",
  "menu.shell.pane.split:right": "Split Right",
  "menu.shell.pane.split:down": "Split Down",
  "menu.shell.selectPane": "Select Pane",
  "menu.shell.swapPane": "Swap Pane",
  "menu.shell.resizePane": "Resize Pane",
  "menu.shell.dir.left": "Left",
  "menu.shell.dir.right": "Right",
  "menu.shell.dir.up": "Up",
  "menu.shell.dir.down": "Down",
  "menu.shell.resize.left": "Move Edge Left",
  "menu.shell.resize.right": "Move Edge Right",
  "menu.shell.resize.up": "Move Edge Up",
  "menu.shell.resize.down": "Move Edge Down",
  "menu.shell.pane.equalize": "Equalize Panes",
  "menu.shell.pane.zoom": "Zoom Pane",
  "menu.shell.pane.close": "Close Pane",
  "menu.shell.tab.close": "Close Tab",
  "menu.shell.selectSpace": "Select Space",
  "menu.shell.space.prev": "Previous Space",
  "menu.shell.space.next": "Next Space",
  "menu.shell.space.new": "New Space",
  "menu.dialog.chooseHc": "Choose herdr-core's hc",
} as const;

export type DesktopMenuKey = keyof typeof DESKTOP_MENU_EN;

const DESKTOP_MENU_KO: Readonly<Record<DesktopMenuKey, string>> = {
  "menu.app.checkForUpdates": "업데이트 확인…",
  "menu.app.settings": "설정…",
  "menu.file": "파일",
  "menu.file.closeWindow": "창 닫기",
  "menu.view": "보기",
  "menu.view.commandPalette": "명령 팔레트…",
  "menu.view.forceReload": "강제 새로고침",
  "menu.view.defaultTextSize": "기본 글자 크기",
  "menu.view.biggerText": "글자 크게",
  "menu.view.smallerText": "글자 작게",
  "menu.help.github": "GitHub에서 Doriterm 보기",
  "menu.shell": "셸",
  "menu.shell.tab.new": "새 탭",
  "menu.shell.app.open_file": "파일 열기",
  "menu.shell.app.open_browser": "브라우저 열기",
  "menu.shell.tab.rename": "탭 이름 변경…",
  "menu.shell.pane.split:right": "오른쪽 분할",
  "menu.shell.pane.split:down": "아래 분할",
  "menu.shell.selectPane": "창 선택",
  "menu.shell.swapPane": "창 바꾸기",
  "menu.shell.resizePane": "창 크기 조절",
  "menu.shell.dir.left": "왼쪽",
  "menu.shell.dir.right": "오른쪽",
  "menu.shell.dir.up": "위",
  "menu.shell.dir.down": "아래",
  "menu.shell.resize.left": "왼쪽 테두리 이동",
  "menu.shell.resize.right": "오른쪽 테두리 이동",
  "menu.shell.resize.up": "위쪽 테두리 이동",
  "menu.shell.resize.down": "아래쪽 테두리 이동",
  "menu.shell.pane.equalize": "창 크기 균등화",
  "menu.shell.pane.zoom": "창 확대/축소",
  "menu.shell.pane.close": "창 닫기",
  "menu.shell.tab.close": "탭 닫기",
  "menu.shell.selectSpace": "공간 선택",
  "menu.shell.space.prev": "이전 공간",
  "menu.shell.space.next": "다음 공간",
  "menu.shell.space.new": "새 공간",
  "menu.dialog.chooseHc": "herdr-core의 hc 선택",
};

assertCatalogParity(DESKTOP_MENU_EN, DESKTOP_MENU_KO);

export const DESKTOP_MENU_CATALOG: LocaleCatalogBundle<DesktopMenuKey> = {
  en: DESKTOP_MENU_EN,
  ko: DESKTOP_MENU_KO,
} as const;

export function desktopMenuT(key: DesktopMenuKey, locale: Locale = DEFAULT_LOCALE): string {
  return translate(DESKTOP_MENU_CATALOG, locale, key);
}

const NOTICE_EN = {
  "notice.action.allow": "Allow",
  "notice.action.deny": "Deny",
  "notice.sentence.input": "An agent is waiting for your input.",
  "notice.sentence.permission": "An agent is asking for permission.",
  "notice.sentence.done": "An agent finished its turn.",
  "notice.sentence.error": "An agent stopped with an error.",
  "notice.sentence.test": "Notifications from this host work.",
  "notice.phrase.input": "Waiting for your input",
  "notice.phrase.permission": "Asking for permission",
  "notice.phrase.done": "Finished its turn",
  "notice.phrase.error": "Stopped with an error",
  "notice.phrase.test": "Notifications work",
  "notice.desktop.testWork": "Notifications on this computer work.",
  "notice.sw.fallbackBody": "Open Doriterm to see what changed.",
  "notice.banner.waitingTitle": "Allow is waiting",
  "notice.banner.waitingBody": "It is sent once this window is on screen.",
  "notice.banner.sendingTitle": "Allowing",
  "notice.banner.sendingBody": "Checking the prompt is still on screen, then answering it.",
  "notice.banner.answeredTitle": "Allowed",
  "notice.banner.answeredBody": "The agent got your answer.",
  "notice.banner.staleTitle": "Nothing was sent",
  "notice.banner.staleBody": "The prompt was already answered or has changed. Answer it in the terminal.",
  "notice.banner.failedTitle": "Did not go through",
  "notice.banner.failedBody": "Nothing was sent. Answer it in the terminal.",
  "notice.banner.unknownTitle": "Not confirmed",
  "notice.banner.unknownBody": "The answer may have reached the agent. Check the terminal before answering again.",
  "notice.banner.dismiss": "Dismiss",
  "notice.desktop.testOff": "Notifications are off.",
  "notice.desktop.testNotConnected": "Doriterm is not following the agents yet: it is not connected to the host.",
  "notice.desktop.testRetry": "Doriterm is not following the agents: {reason}.",
  "notice.desktop.testAllOff": "Every event is turned off, so no agent would notify.",
  "notice.desktop.testHostMuted":
    "Notifications from {host} are turned off, and no other machine is running a terminal right now.",
  "notice.desktop.testAllMuted": "Notifications from every machine running a terminal right now are turned off.",
  "notice.desktop.theHost": "the host",
  "notice.desktop.showFailed": "Could not show a notification. {reason}",
  "notice.desktop.runFailed": "Could not {what}. {reason}",
  "notice.desktop.stepCheck": "read the notification settings",
  "notice.desktop.stepTest": "send a test notification",
} as const;

export type NoticeKey = keyof typeof NOTICE_EN;

const NOTICE_KO: Readonly<Record<NoticeKey, string>> = {
  "notice.action.allow": "허용",
  "notice.action.deny": "거부",
  "notice.sentence.input": "에이전트가 입력을 기다리고 있습니다.",
  "notice.sentence.permission": "에이전트가 권한 승인을 요청하고 있습니다.",
  "notice.sentence.done": "에이전트가 작업을 마쳤습니다.",
  "notice.sentence.error": "에이전트가 오류로 중단되었습니다.",
  "notice.sentence.test": "이 호스트의 알림이 정상 작동합니다.",
  "notice.phrase.input": "입력 대기 중",
  "notice.phrase.permission": "권한 승인 요청 중",
  "notice.phrase.done": "작업 완료",
  "notice.phrase.error": "오류로 중단됨",
  "notice.phrase.test": "알림 정상 작동",
  "notice.desktop.testWork": "이 컴퓨터의 알림이 정상 작동합니다.",
  "notice.sw.fallbackBody": "변경된 내용을 보려면 Doriterm을 여세요.",
  "notice.banner.waitingTitle": "허용 대기 중",
  "notice.banner.waitingBody": "이 창이 화면에 표시되면 전송됩니다.",
  "notice.banner.sendingTitle": "허용 전송 중",
  "notice.banner.sendingBody": "프롬프트가 아직 화면에 있는지 확인한 뒤 응답합니다.",
  "notice.banner.answeredTitle": "허용됨",
  "notice.banner.answeredBody": "에이전트에게 응답이 전달되었습니다.",
  "notice.banner.staleTitle": "전송되지 않았습니다",
  "notice.banner.staleBody": "이미 응답했거나 프롬프트가 변경되었습니다. 터미널에서 직접 응답하세요.",
  "notice.banner.failedTitle": "전송에 실패했습니다",
  "notice.banner.failedBody": "아무것도 전송되지 않았습니다. 터미널에서 직접 응답하세요.",
  "notice.banner.unknownTitle": "확인되지 않음",
  "notice.banner.unknownBody": "응답이 에이전트에 도달했을 수 있습니다. 다시 응답하기 전에 터미널을 확인하세요.",
  "notice.banner.dismiss": "닫기",
  "notice.desktop.testOff": "알림이 꺼져 있습니다.",
  "notice.desktop.testNotConnected": "Doriterm이 아직 호스트에 연결되지 않아 에이전트 상태를 수신하고 있지 않습니다.",
  "notice.desktop.testRetry": "Doriterm이 에이전트 상태를 수신하지 못하고 있습니다: {reason}.",
  "notice.desktop.testAllOff": "모든 이벤트 알림이 꺼져 있어 에이전트 알림이 울리지 않습니다.",
  "notice.desktop.testHostMuted": "{host}의 알림이 꺼져 있으며, 현재 터미널이 실행 중인 다른 머신이 없습니다.",
  "notice.desktop.testAllMuted": "현재 터미널이 실행 중인 모든 머신의 알림이 꺼져 있습니다.",
  "notice.desktop.theHost": "호스트",
  "notice.desktop.showFailed": "알림을 표시하지 못했습니다. {reason}",
  "notice.desktop.runFailed": "{what} 작업을 수행하지 못했습니다. {reason}",
  "notice.desktop.stepCheck": "알림 설정 읽기",
  "notice.desktop.stepTest": "테스트 알림 보내기",
};

assertCatalogParity(NOTICE_EN, NOTICE_KO);

export const NOTICE_CATALOG: LocaleCatalogBundle<NoticeKey> = {
  en: NOTICE_EN,
  ko: NOTICE_KO,
} as const;

export function noticeT(key: NoticeKey, params?: TranslationParams, locale: Locale = DEFAULT_LOCALE): string {
  return translate(NOTICE_CATALOG, locale, key, params);
}
