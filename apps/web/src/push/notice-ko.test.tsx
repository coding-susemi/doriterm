import { describe, expect, test } from "bun:test";
import { noticeT, resetLocaleStore, setLocalePreference } from "@doriface/i18n";
import type { PushNotice } from "@doriface/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { answerActions, noticeDisplay } from "./notice-display.ts";
import { PromptAnswerBanner } from "./prompt-answer-banner.tsx";
import { answerFromPage, dismissPromptAnswer } from "./prompt-answer.ts";

const notice = (k: PushNotice["k"]): PushNotice => ({
  v: 1,
  n: "AAAAAAAAAAAAAAAAAAAAAA",
  k,
  h: "abcdefghijklmnopqrstuvwxyz",
});

describe("Todo 16 SW and push notification localization", () => {
  test("answerActions('ko') localizes Allow/Deny labels while keeping action IDs unchanged", () => {
    expect(answerActions("ko")).toEqual([
      { action: "allow", title: "허용" },
      { action: "deny", title: "거부" },
    ]);
    expect(answerActions("en")).toEqual([
      { action: "allow", title: "Allow" },
      { action: "deny", title: "Deny" },
    ]);
  });

  test("noticeDisplay and SW fallback copy render in Korean when locale is ko", () => {
    const perm = noticeDisplay(notice("permission"), undefined, 2, undefined, "ko");
    expect(perm.title).toBe("Doriterm");
    expect(perm.body).toBe("에이전트가 권한 승인을 요청하고 있습니다.");
    expect(perm.actions).toEqual([
      { action: "allow", title: "허용" },
      { action: "deny", title: "거부" },
    ]);

    const ctx = noticeDisplay(
      notice("input"),
      undefined,
      2,
      { machine: "box", space: "api", agent: "claude", ask: "계속할까요?" },
      "ko",
    );
    expect(ctx.title).toBe("claude@box");
    expect(ctx.body).toBe("api — 입력 대기 중\n“계속할까요?”");

    expect(noticeT("notice.sw.fallbackBody", undefined, "ko")).toBe("변경된 내용을 보려면 Doriterm을 여세요.");
  });

  test("PromptAnswerBanner renders Korean status copy in ko mode", async () => {
    setLocalePreference("ko");
    try {
      await answerFromPage(
        "t1",
        async () => ({ t: "stale", terminal: "t1" }),
        async () => {},
      );
      const html = renderToStaticMarkup(<PromptAnswerBanner />);
      expect(html).toContain("전송되지 않았습니다");
      expect(html).toContain("닫기");
    } finally {
      dismissPromptAnswer();
      resetLocaleStore();
    }
  });
});
