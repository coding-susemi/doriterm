import { matchSettings } from "./setting-rows.ts";
import { sectionLabel, type SectionId } from "./settings-sections.tsx";

/**
 * What each section holds, in the words its groups, rows and own searches use (#1460). A section's name always counts
 * as well, so it is not repeated here. Keep a section's words next to its rows when they change.
 */
const SECTION_WORDS: Readonly<Record<SectionId, readonly string[]>> = {
  links: [
    "web links",
    "email addresses",
    "hyperlink",
    "url",
    "open in",
    "browser",
    "mailto",
    "copy link",
    "웹 링크",
    "이메일",
    "링크",
  ],
  device: [
    "host",
    "this device",
    "pair a device",
    "paired devices",
    "revoke",
    "add to home screen",
    "install",
    "keep the screen awake",
    "keep running in the background",
    "dock",
    "menu bar",
    "getting started",
    "advanced connection",
    "connect through",
    "relay",
    "loopback",
    "이 기기",
    "호스트",
    "릴레이",
    "화면 켜짐",
  ],
  machines: [
    "mesh",
    "members",
    "join requests",
    "approval",
    "approve",
    "revoke",
    "remove",
    "online",
    "offline",
    "connect a machine",
    "pair",
    "invite",
    "join",
    "phone",
    "command",
    "qr",
    "머신",
    "메시",
    "초대",
    "연결",
    "승인",
  ],
  terminal: [
    "font",
    "font size",
    "cursor",
    "scrollback",
    "ghostty",
    "config",
    "colors",
    "padding",
    "opacity",
    "bell",
    "터미널",
    "글꼴",
    "커서",
    "색상",
  ],
  keyboard: [
    "keyboard",
    "key bar",
    "keys bar",
    "your keys",
    "packs",
    "extra keys",
    "phone keys",
    "ctrl chords",
    "키 바",
    "키보드",
    "단축키",
  ],
  notifications: ["alerts", "push", "test notification", "following", "알림", "푸시"],
  appearance: [
    "theme",
    "dark",
    "light",
    "night",
    "day",
    "density",
    "text size",
    "font size",
    "show app name",
    "doriterm",
    "wordmark",
    "logo",
    "herdr-app theme",
    "language",
    "언어",
    "모양",
    "테마",
    "글자 크기",
  ],
  keybindings: ["shortcuts", "shortcut", "bindings", "import keybindings", "단축키", "키 바인딩"],
  voice: ["dictation", "dictate", "speech recognition", "microphone", "language", "음성", "받아쓰기", "마이크", "언어"],
  privacy: [
    "diagnostics",
    "telemetry",
    "usage analytics",
    "crash reports",
    "sentry",
    "otlp",
    "opt out",
    "forget",
    "delete telemetry data",
    "privacy policy",
    "개인정보",
    "진단",
    "사용 통계",
    "텔레메트리",
  ],
};

/**
 * The sections whose name, words or settings (setting-rows.ts, #1528) hold the query, case-insensitive, in list order;
 * an empty query keeps them all.
 */
export function matchSections<T extends { readonly id: SectionId; readonly label: string }>(
  sections: readonly T[],
  query: string,
): readonly T[] {
  const wanted = query.trim().toLowerCase();
  if (wanted === "") return sections;
  const holding = new Set(matchSettings(wanted).map((hit) => hit.section));
  return sections.filter(
    (section) =>
      section.label.toLowerCase().includes(wanted) ||
      sectionLabel(section.id, "ko").toLowerCase().includes(wanted) ||
      SECTION_WORDS[section.id].some((word) => word.includes(wanted)) ||
      holding.has(section.id),
  );
}
