import { getLocale, noticeT, type Locale } from "@doriface/i18n";
import { type NoticeText, noticeText as textOf } from "@doriface/protocol";
import type { DesktopNotice } from "../shared/bridge.ts";

export const noticeText = (notice: DesktopNotice, locale: Locale = getLocale()): NoticeText =>
  notice.kind === "test" && notice.context === undefined
    ? { title: "Doriterm", body: noticeT("notice.desktop.testWork", undefined, locale) }
    : textOf(notice.kind, notice.context, locale);
