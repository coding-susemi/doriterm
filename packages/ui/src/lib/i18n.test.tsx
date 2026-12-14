import { resetLocaleStore, setLocalePreference, type LocaleStorage } from "@doriface/i18n";
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentCard } from "../components/agent-card.tsx";
import { AgentFold } from "../components/agent-fold.tsx";
import { ApprovalBanner } from "../components/approval-banner.tsx";
import { CommandPalette } from "../components/command-palette.tsx";
import { StatusChip } from "../components/status.tsx";
import { VoiceStrip } from "../components/voice-strip.tsx";
import { WaitingKeysCard } from "../components/waiting-keys-card.tsx";

const memStorage = (): LocaleStorage => {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
  };
};

describe("@doriface/ui Korean localization", () => {
  test("renders UI components in Korean when locale is set to ko", () => {
    const storage = memStorage();
    setLocalePreference("ko", storage);
    try {
      const chip = renderToStaticMarkup(<StatusChip status="blocked" />);
      expect(chip).toContain("확인 필요");

      const waiting = renderToStaticMarkup(
        <WaitingKeysCard
          prompt="Continue?"
          keys={[{ key: "y", label: "y", name: "Yes" }]}
          pressed={undefined}
          failed={false}
          onPress={() => {}}
        />,
      );
      expect(waiting).toContain("확인 필요");
      expect(waiting).toContain("입력 대기 중");

      const card = renderToStaticMarkup(
        <AgentCard
          agent={{ id: "a1", name: "worker", status: "working", age: "<1m", space: "main" }}
          parentName="root"
        />,
      );
      expect(card).toContain("방금");
      expect(card).toContain("하위 세션:");

      const fold = renderToStaticMarkup(
        <AgentFold name="root" folded count={2} blocked={1} urgency="blocked" onToggle={() => {}} />,
      );
      expect(fold).toContain("root의 하위 세션 2개 펼치기, 1개 확인 필요");

      const palette = renderToStaticMarkup(
        <CommandPalette commands={[{ id: "c1", label: "새 탭", group: "동작" }]} defaultQuery="없는명령" />,
      );
      expect(palette).toContain("명령 또는 에이전트 입력");
      expect(palette).toContain("일치하는 항목이 없습니다");

      const approval = renderToStaticMarkup(
        <ApprovalBanner
          prompt={{
            agent: "Claude",
            kind: "permission",
            asks: "wants to run",
            question: "Run?",
            command: "ls",
            body: "",
            context: [],
            files: [],
            multi: false,
            options: [{ id: "1", label: "Allow", keys: ["1"], declines: false, typed: false }],
          }}
          state={{ kind: "stale" }}
        />,
      );
      expect(approval).toContain("프롬프트가 사라졌습니다.");

      const voice = renderToStaticMarkup(
        <VoiceStrip state={{ kind: "error", reason: "permission" }} target="shell" language="한국어" />,
      );
      expect(voice).toContain("마이크 권한이 꺼져 있습니다");
    } finally {
      resetLocaleStore();
    }
  });
});
