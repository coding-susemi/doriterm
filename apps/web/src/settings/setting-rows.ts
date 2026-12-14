import type { Locale } from "@doriface/i18n";
import { KEYS } from "../ghostty/keys.ts";
import type { SectionId } from "./settings-sections.tsx";

/**
 * One setting a search can land on (#1528): the words its row shows, the section that holds it, and how to find the row
 * once that section is drawn: `anchor` is the id of the row's title, else the row is the one whose title reads `title`.
 */
export interface SettingHit {
  readonly section: SectionId;
  readonly title: string;
  readonly detail: string;
  readonly anchor?: string;
  readonly words: readonly string[];
}

const row = (section: SectionId, title: string, detail: string, words: readonly string[] = []): SettingHit => ({
  section,
  title,
  detail,
  words,
});

/** The id of this machine's row in Machines, which carries its agent skill line and Install or Update. */
export const AGENT_SKILL_ROW = "machines-agent-skill";
export const LANGUAGE_ROW = "appearance-language";

/** The rows each section draws, in its words. Keep a row here next to the row itself when its title changes. */
const ROWS: readonly SettingHit[] = [
  row("device", "Keep the screen awake", "While a terminal is open", [
    "screen",
    "sleep",
    "wake lock",
    "화면",
    "켜짐",
    "절전",
  ]),
  row("device", "Show typing before the host echoes it", "Predictive typing on slow links", [
    "predict",
    "local echo",
    "latency",
    "typing",
    "입력",
    "에코",
    "지연",
  ]),
  row("device", "Install Doriterm", "As an app on this device", ["install", "app", "설치", "앱"]),
  row("device", "Add to Home Screen", "As an app on this phone", ["install", "home screen", "app", "홈 화면", "설치"]),
  row("device", "Getting started", "The first-run guide", ["guide", "tour", "시작하기", "안내"]),
  row("device", "Timings on this device", "How long taps, terminals and loads took here", [
    "timings",
    "performance",
    "speed",
    "perf",
    "성능",
    "속도",
    "시간",
  ]),
  row("device", "Relay", "The relay this app connects through", ["relay", "self-hosted", "릴레이"]),
  row("device", "Connect through", "Relay or loopback", ["loopback", "route", "연결 경로", "루프백"]),
  row("machines", "Open an invite on your host", "One command on the host", [
    "invite",
    "pair",
    "join",
    "초대",
    "페어링",
  ]),
  row("machines", "Join from the other computer", "With the invite", ["join", "pair", "참가", "연결"]),
  row("machines", "A phone that uses one host only", "Pair a phone", ["phone", "pair", "qr", "휴대폰", "QR"]),
  {
    ...row("machines", "Agent skill", "Install the Doriterm skill for Claude Code, Codex and OpenCode", [
      "skill",
      "agent skill",
      "claude",
      "codex",
      "opencode",
      "스킬",
      "에이전트",
    ]),
    anchor: AGENT_SKILL_ROW,
  },
  row("keyboard", "In the bar", "The keys on the phone's key bar, in order", [
    "keys",
    "key bar",
    "keys bar",
    "extra keys",
    "phone keys",
    "키 바",
    "키",
  ]),
  row("keyboard", "Add keys", "Keys to put in the bar", ["add keys", "more keys", "키 추가"]),
  row("keyboard", "Packs", "Shortcut packs for the key bar", ["packs", "ctrl chords", "팩", "단축키"]),
  row("keyboard", "Your keys", "Keys you made", ["custom keys", "your keys", "사용자 키"]),
  row("links", "Web links", "Where http and https links open", [
    "link",
    "url",
    "browser",
    "open",
    "hyperlink",
    "링크",
    "웹",
  ]),
  row("links", "File paths", "Where file paths open", ["file", "path", "viewer", "image", "pdf", "파일", "경로"]),
  row("links", "Email addresses", "Where mailto links open", ["mail", "mailto", "email", "link", "이메일"]),
  row("notifications", "Notifications on this device", "Alerts when an agent needs you", [
    "alerts",
    "push",
    "알림",
    "푸시",
  ]),
  row("notifications", "Send a test notification", "Check that alerts arrive", [
    "test",
    "alerts",
    "push",
    "테스트 알림",
  ]),
  row("appearance", "Text size", "The interface's text size", ["font size", "zoom", "글자 크기", "확대"]),
  {
    ...row("appearance", "Language", "Interface language: follow the system, Korean, or English", [
      "language",
      "locale",
      "korean",
      "english",
      "언어",
      "한국어",
      "영어",
      "시스템",
    ]),
    anchor: "appearance-language",
  },
  row("appearance", "Appearance", "Theme: dark, light or the system's", [
    "theme",
    "dark",
    "light",
    "night",
    "day",
    "모양",
    "테마",
    "다크",
    "라이트",
  ]),
  row("appearance", "Terminal", "Keep the terminals dark while the app is light", [
    "terminal theme",
    "always dark",
    "match app",
    "nord",
    "터미널",
    "터미널 테마",
  ]),
  row("appearance", "Density", "How much room the rows take", ["compact", "spacing", "표시 밀도", "간격"]),
  row("appearance", "Show app name", "Show Doriterm beside the icon in the workspace sidebar", [
    "doriterm",
    "wordmark",
    "logo",
    "app name",
    "brand",
    "sidebar",
    "title bar",
    "titlebar",
    "앱 이름",
    "로고",
  ]),
  row("appearance", "Import a herdr-app theme", "From a theme file", [
    "theme",
    "herdr-app theme",
    "import",
    "테마 가져오기",
  ]),
  row("keybindings", "Import keybinds…", "From a Ghostty config", [
    "keybinds",
    "keybindings",
    "import",
    "ghostty",
    "단축키",
    "키 바인딩",
  ]),
  row("voice", "Languages", "The languages dictation listens for", [
    "dictation",
    "speech",
    "language",
    "음성",
    "받아쓰기",
    "언어",
  ]),
  row("voice", "Speech engine", "Where dictation runs", [
    "dictation",
    "dictate",
    "microphone",
    "soniox",
    "음성 엔진",
    "마이크",
  ]),
  row("privacy", "Usage analytics", "Anonymous app and connection events over OTLP", [
    "telemetry",
    "analytics",
    "otlp",
    "diagnostics",
    "privacy",
    "사용 통계",
    "진단",
  ]),
  row("privacy", "Crash reports", "Error and crash diagnostics only", [
    "crash",
    "errors",
    "sentry",
    "diagnostics",
    "privacy",
    "충돌 보고서",
  ]),
  row("privacy", "Turn off all telemetry", "Disable usage analytics and crash reports at once", [
    "opt out",
    "disable",
    "telemetry",
    "privacy",
    "텔레메트리 끄기",
  ]),
  row("privacy", "Delete my telemetry data", "Clear local queue and request collector erasure", [
    "forget",
    "erase",
    "delete",
    "telemetry",
    "privacy",
    "데이터 삭제",
  ]),
];

const KO_ROWS: Readonly<Record<string, { readonly title: string; readonly detail: string }>> = {
  "device|Keep the screen awake|": { title: "화면 켜짐 유지", detail: "터미널이 열려 있는 동안" },
  "device|Show typing before the host echoes it|": {
    title: "호스트 응답 전 입력 미리 표시",
    detail: "느린 연결에서 예측 입력 표시",
  },
  "device|Install Doriterm|": { title: "Doriterm 설치", detail: "이 기기에 앱으로 설치" },
  "device|Add to Home Screen|": { title: "홈 화면에 추가", detail: "이 휴대폰에 앱으로 추가" },
  "device|Getting started|": { title: "시작하기", detail: "처음 실행 안내" },
  "device|Timings on this device|": {
    title: "이 기기의 응답 시간",
    detail: "탭, 터미널, 로드에 걸린 시간 기록",
  },
  "device|Relay|": { title: "릴레이", detail: "이 앱이 연결에 사용하는 릴레이" },
  "device|Connect through|": { title: "연결 경로", detail: "릴레이 또는 루프백" },
  "machines|Open an invite on your host|": {
    title: "호스트에서 초대 열기",
    detail: "호스트에서 명령 하나로 초대 생성",
  },
  "machines|Join from the other computer|": { title: "다른 컴퓨터에서 참가", detail: "초대 링크로 참가" },
  "machines|A phone that uses one host only|": { title: "단일 호스트만 쓰는 휴대폰", detail: "휴대폰 페어링" },
  [`machines|Agent skill|${AGENT_SKILL_ROW}`]: {
    title: "에이전트 스킬",
    detail: "Claude Code, Codex, OpenCode용 Doriterm 스킬 설치",
  },
  "keyboard|In the bar|": { title: "키 바 항목", detail: "휴대폰 키 바에 표시되는 키와 순서" },
  "keyboard|Add keys|": { title: "키 추가", detail: "키 바에 넣을 키 선택" },
  "keyboard|Packs|": { title: "단축키 팩", detail: "키 바용 단축키 모음" },
  "keyboard|Your keys|": { title: "사용자 정의 키", detail: "직접 만든 키" },
  "links|Web links|": { title: "웹 링크", detail: "http 및 https 링크를 여는 위치" },
  "links|File paths|": { title: "파일 경로", detail: "파일 경로를 여는 위치" },
  "links|Email addresses|": { title: "이메일 주소", detail: "mailto 링크를 여는 위치" },
  "notifications|Notifications on this device|": {
    title: "이 기기의 알림",
    detail: "에이전트가 확인을 요청할 때 알림",
  },
  "notifications|Send a test notification|": { title: "테스트 알림 보내기", detail: "알림 수신 확인" },
  "appearance|Text size|": { title: "글자 크기", detail: "터미널 인터페이스 글자 크기" },
  [`appearance|Language|${LANGUAGE_ROW}`]: {
    title: "언어",
    detail: "인터페이스 언어: 시스템 설정 따름, 한국어 또는 English",
  },
  "appearance|Appearance|": { title: "모양", detail: "테마: 다크, 라이트 또는 시스템 설정" },
  "appearance|Terminal|": { title: "터미널", detail: "앱이 라이트 테마여도 터미널을 어둡게 유지" },
  "appearance|Density|": { title: "표시 밀도", detail: "목록과 행이 차지하는 여백 크기" },
  "appearance|Show app name|": { title: "앱 이름 표시", detail: "사이드바 아이콘 옆에 Doriterm 이름 표시" },
  "appearance|Import a herdr-app theme|": { title: "herdr-app 테마 가져오기", detail: "테마 파일(.json)에서 가져오기" },
  "keybindings|Import keybinds…|": { title: "단축키 가져오기…", detail: "Ghostty 설정에서 가져오기" },
  "voice|Languages|": { title: "언어", detail: "받아쓰기가 인식할 언어" },
  "voice|Speech engine|": { title: "음성 엔진", detail: "받아쓰기를 처리할 엔진" },
  "privacy|Usage analytics|": { title: "사용 통계", detail: "OTLP로 전송되는 익명 앱 및 연결 이벤트" },
  "privacy|Crash reports|": { title: "충돌 보고서", detail: "오류 및 충돌 진단 정보만 전송" },
  "privacy|Turn off all telemetry|": { title: "모든 텔레메트리 끄기", detail: "사용 통계와 충돌 보고서를 한 번에 끔" },
  "privacy|Delete my telemetry data|": {
    title: "내 텔레메트리 데이터 삭제",
    detail: "로컬 대기열 비우기 및 서버 삭제 요청",
  },
};

const TERMINAL_ROWS: readonly SettingHit[] = KEYS.map((def) => ({
  section: "terminal",
  title: def.label ?? def.key,
  detail: def.description,
  anchor: `terminal-${def.key}`,
  words: [def.key],
}));

const TERMINAL_KO_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  "font-family": ["터미널", "글꼴", "폰트"],
  "font-size": ["터미널", "글꼴 크기", "글자 크기"],
  "cursor-style": ["터미널", "커서", "모양"],
  "cursor-blink": ["터미널", "커서", "깜빡임"],
  "cursor-color": ["터미널", "커서", "색상"],
  theme: ["터미널", "테마", "색상"],
  background: ["터미널", "배경색"],
  foreground: ["터미널", "글자색"],
  "scrollback-limit": ["터미널", "스크롤백", "기록"],
  "copy-on-select": ["터미널", "선택 시 복사", "복사"],
  "unfocused-split-opacity": ["터미널", "분할", "불투명도"],
};

const ALL: readonly SettingHit[] = [...ROWS, ...TERMINAL_ROWS];

const hitKey = (hit: SettingHit): string => `${hit.section}|${hit.title}|${hit.anchor ?? ""}`;

export function localizedSettingHit(hit: SettingHit, locale: Locale): SettingHit {
  if (locale !== "ko") return hit;
  const ko = KO_ROWS[hitKey(hit)];
  if (ko === undefined) return hit;
  return { ...hit, title: ko.title, detail: ko.detail };
}

const holds = (hit: SettingHit, wanted: string): boolean => {
  if (
    hit.title.toLowerCase().includes(wanted) ||
    hit.detail.toLowerCase().includes(wanted) ||
    hit.words.some((word) => word.includes(wanted))
  ) {
    return true;
  }
  const ko = KO_ROWS[hitKey(hit)];
  if (ko !== undefined && (ko.title.toLowerCase().includes(wanted) || ko.detail.toLowerCase().includes(wanted))) {
    return true;
  }
  if (hit.section === "terminal") {
    if ("터미널".includes(wanted)) return true;
    const extra = TERMINAL_KO_KEYWORDS[hit.words[0] ?? ""];
    if (extra?.some((w) => w.includes(wanted)) === true) return true;
  }
  return false;
};

/** The settings whose title, description or words hold the query, case-insensitive; none for an empty query. */
export function matchSettings(query: string): readonly SettingHit[] {
  const wanted = query.trim().toLowerCase();
  return wanted === "" ? [] : ALL.filter((hit) => holds(hit, wanted));
}
