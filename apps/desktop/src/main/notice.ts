import { getLocale, type Locale } from "@doriface/i18n";
import { Notification } from "electron";
import type { DesktopNotice, NoticeAnswer } from "../shared/bridge.ts";
import { showAndAnswer, type Wait } from "./notice-answer.ts";
import { noticeText } from "./notice-text.ts";

export { noticeText };

/** Shown notifications, held until clicked or closed: one only referenced by the OS can be collected with its click. */
const live = new Set<Notification>();

/** Shows one notification and answers whether the OS took it (notice-answer.ts); a click opens its terminal. */
export function showNotice(
  notice: DesktopNotice,
  open: (terminal: string | null) => void,
  wait?: Wait,
  locale: Locale = getLocale(),
): Promise<NoticeAnswer> {
  const shown = new Notification(noticeText(notice, locale));
  live.add(shown);
  shown.once("click", () => {
    live.delete(shown);
    open(notice.terminal);
  });
  shown.once("close", () => live.delete(shown));
  return showAndAnswer(shown, wait);
}
