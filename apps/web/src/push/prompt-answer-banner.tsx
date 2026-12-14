import { getLocale, noticeT, type Locale, type NoticeKey } from "@doriface/i18n";
import { Button, Notice, useLocale } from "@doriface/ui";
import { type AnswerPhase, dismissPromptAnswer, usePromptAnswer } from "./prompt-answer.ts";

const SHOWN_KEYS: Readonly<
  Record<AnswerPhase, { tone: "info" | "warning" | "error"; titleKey: NoticeKey; bodyKey: NoticeKey }>
> = {
  waiting: { tone: "info", titleKey: "notice.banner.waitingTitle", bodyKey: "notice.banner.waitingBody" },
  sending: { tone: "info", titleKey: "notice.banner.sendingTitle", bodyKey: "notice.banner.sendingBody" },
  answered: { tone: "info", titleKey: "notice.banner.answeredTitle", bodyKey: "notice.banner.answeredBody" },
  stale: { tone: "warning", titleKey: "notice.banner.staleTitle", bodyKey: "notice.banner.staleBody" },
  failed: { tone: "error", titleKey: "notice.banner.failedTitle", bodyKey: "notice.banner.failedBody" },
  unknown: { tone: "warning", titleKey: "notice.banner.unknownTitle", bodyKey: "notice.banner.unknownBody" },
};

/** The state of an Allow tapped on a notification, over the workspace until it is dismissed. */
export function PromptAnswerBanner() {
  const locale: Locale = useLocale() ?? getLocale();
  const answer = usePromptAnswer();
  if (answer === null) return null;
  const shown = SHOWN_KEYS[answer.phase];
  return (
    <div className="pointer-events-none fixed inset-x-0 top-14 z-50 flex justify-center px-4">
      <div
        // The notice's tints are translucent; over a live terminal the banner needs its own opaque surface.
        className="pointer-events-auto w-full max-w-md rounded-lg bg-background shadow-lg"
        data-prompt-answer={answer.phase}
        data-prompt-terminal={answer.terminal}
      >
        <Notice
          tone={shown.tone}
          title={noticeT(shown.titleKey, undefined, locale)}
          actions={
            answer.phase === "waiting" || answer.phase === "sending" ? null : (
              <Button size="sm" onClick={dismissPromptAnswer}>
                {noticeT("notice.banner.dismiss", undefined, locale)}
              </Button>
            )
          }
        >
          {noticeT(shown.bodyKey, undefined, locale)}
        </Notice>
      </div>
    </div>
  );
}
