import type { HcConnection } from "@doriface/client";
import { assertCatalogParity, CORE_CATALOG, getLocale, resetLocaleStore } from "@doriface/i18n";
import { PANEL_MODS } from "@doriface/protocol/panels";
import {
  AgentCard,
  AgentFold,
  ApprovalBanner,
  BUILTIN_PALETTES,
  CommandPalette,
  DirectionPad,
  EmptyState,
  ExtraKeysBar,
  FindBar,
  Notice,
  resolveTheme,
  StatusChip,
  StatusIndicator,
  TelemetryConsentDialog,
  ThemeBrowser,
  UI_CATALOG,
  VoiceServerConsent,
  VoiceStrip,
  WaitingKeysCard,
} from "@doriface/ui";
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { themeChoices } from "../appearance/appearance.ts";
import { BrowserBar } from "../browser/browser-bar.tsx";
import { CrashScreen } from "../crash/crash-screen.tsx";
import { RegionCrash } from "../crash/region-crash.tsx";
import { DashboardPane } from "../dashboard/dashboard-pane.tsx";
import type { PanelActions } from "../workspace/pane-kinds.tsx";
import { phoneSectionView } from "../workspace/phone-pane-screen.tsx";
import { layout as baseLayout, tab as baseTab } from "../workspace/shell-actions.fixture.ts";
import { DASHBOARD_EN, DASHBOARD_KO } from "./catalogs/dashboard.ts";
import { DEVICES_KEYS_EN, DEVICES_KEYS_KO } from "./catalogs/devices-keys.ts";
import { FLOWS_EN, FLOWS_KO } from "./catalogs/flows.ts";
import { PANELS_RUNTIME_EN, PANELS_RUNTIME_KO } from "./catalogs/panels-runtime.ts";
import { SETTINGS_EN, SETTINGS_KO } from "./catalogs/settings.ts";
import { SETTINGS_EXTRA_EN, SETTINGS_EXTRA_KO } from "./catalogs/settings-extra.ts";
import { WORKSPACE_EN, WORKSPACE_KO } from "./catalogs/workspace.ts";
import { assertNoEnglishDomLeaks } from "./dom-sweep.ts";
import { setWebLocalePreference, WEB_CATALOG } from "./index.ts";
import { resolveKeymap } from "../keys/keymap.ts";
import { targetLabel } from "../links/link-targets.ts";
import { InteractionTimingsPanel } from "../perf/interaction-timings-panel.tsx";
import { ReattachCountsPanel } from "../perf/reattach-counts-panel.tsx";
import { AppearanceSection } from "../settings/appearance-section.tsx";
import { LinksSection } from "../settings/links-section.tsx";
import { localizedSettingHit, matchSettings } from "../settings/setting-rows.ts";
import { matchSections } from "../settings/settings-search.ts";
import { sectionGroupLabel, sectionLabel, SECTIONS } from "../settings/settings-sections.tsx";
import { Ended } from "../terminal/ended.tsx";
import { PasteDialog } from "../terminal/paste-dialog.tsx";
import { terminalMenuEntries } from "../terminal/terminal-menu.ts";
import { Unopened } from "../terminal/unopened.tsx";
import { VoiceDock } from "../voice/voice-dock.tsx";

const ROOT = join(import.meta.dir, "../../../..");
const noop = (): void => {};

if (typeof globalThis.location === "undefined") {
  globalThis.location = {
    href: "https://app.doriterm.com/",
    origin: "https://app.doriterm.com",
    pathname: "/",
    search: "",
    hash: "",
    reload: noop,
    assign: noop,
  } as unknown as Location;
}

const themeLibraryTokens = (): ReadonlySet<string> => {
  const tokens = new Set<string>(["app", "MIT", "Apache", "herdr-app"]);
  for (const [, entry] of themeChoices([])) {
    for (const word of `${entry.name} ${entry.source}`.match(/[A-Za-z]{2,}/g) ?? []) {
      tokens.add(word);
    }
  }
  return tokens;
};

if (typeof globalThis.matchMedia !== "function") {
  globalThis.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: noop,
      removeEventListener: noop,
      addListener: noop,
      removeListener: noop,
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
}

describe("Todo 15 catalog parity, HTML/PWA metadata, and rendered-DOM Korean sweep", () => {
  afterEach(() => {
    resetLocaleStore();
  });

  test("all ui and web catalogs maintain en/ko parity with non-empty translations", () => {
    const sameAsEnglishAllow = new Set([
      "Doriterm",
      "Soniox",
      "OmO",
      "Claude Code",
      "Codex",
      "Cursor",
      "Git",
      "GitHub",
      "Ghostty",
      "herdr-app",
      "Markdown",
      "UTF-8",
      "English",
      "ctrl",
      "cmd",
      "shift",
      "alt",
      "tab",
      "esc",
      "⇧tab",
      "Ctrl",
      "Alt",
      "Shift",
      "Tab",
      "Esc",
      "Enter",
    ]);

    function verifyBundle<K extends string>(
      name: string,
      en: Readonly<Record<K, string>>,
      ko: Readonly<Partial<Record<K, string>>>,
    ): void {
      assertCatalogParity(en, ko);
      for (const key of Object.keys(en) as K[]) {
        const koVal = ko[key] ?? "";
        expect(koVal.trim(), `${name}.${key} must not be empty`).not.toBe("");
        const enVal = en[key];
        if (koVal === enVal && /[A-Za-z]{2,}/.test(enVal) && !sameAsEnglishAllow.has(enVal)) {
          const withoutPlaceholders = enVal.replace(/\{[^}]+\}/g, "").trim();
          if (/[A-Za-z]{2,}/.test(withoutPlaceholders) && withoutPlaceholders.split(/\s+/).length >= 3) {
            throw new Error(`Untranslated prose in ${name}.${key}: ${JSON.stringify(enVal)}`);
          }
        }
      }
    }

    verifyBundle("CORE_CATALOG", CORE_CATALOG.en, CORE_CATALOG.ko);
    verifyBundle("UI_CATALOG", UI_CATALOG.en, UI_CATALOG.ko);
    verifyBundle("WEB_CATALOG", WEB_CATALOG.en, WEB_CATALOG.ko);
    verifyBundle("DEVICES_KEYS", DEVICES_KEYS_EN, DEVICES_KEYS_KO);
    verifyBundle("DASHBOARD", DASHBOARD_EN, DASHBOARD_KO);
    verifyBundle("FLOWS", FLOWS_EN, FLOWS_KO);
    verifyBundle("PANELS_RUNTIME", PANELS_RUNTIME_EN, PANELS_RUNTIME_KO);
    verifyBundle("SETTINGS", SETTINGS_EN, SETTINGS_KO);
    verifyBundle("SETTINGS_EXTRA", SETTINGS_EXTRA_EN, SETTINGS_EXTRA_KO);
    verifyBundle("WORKSPACE", WORKSPACE_EN, WORKSPACE_KO);
  });

  test("index.html and vite.config.ts configure Korean metadata while keeping translate='no'", () => {
    const html = readFileSync(join(ROOT, "apps/web/index.html"), "utf8");
    expect(html).toContain('<html lang="ko" translate="no">');
    expect(html).toContain('<meta name="google" content="notranslate" />');
    expect(html).toContain("어느 기기에서든 내 터미널과 에이전트를 바로.");

    const vite = readFileSync(join(ROOT, "apps/web/vite.config.ts"), "utf8");
    expect(vite).toContain('lang: "ko"');
    expect(vite).toContain("어느 기기에서든 내 터미널과 에이전트를 바로.");
  });

  test("Language switcher and locale preference switch cleanly between ko and en", () => {
    setWebLocalePreference("ko");
    expect(getLocale()).toBe("ko");
    const koAppearance = renderToStaticMarkup(<AppearanceSection />);
    expect(koAppearance).toContain("언어");
    expect(koAppearance).toContain("시스템");
    expect(koAppearance).toContain("한국어");
    expect(koAppearance).toContain("English");
    assertNoEnglishDomLeaks("AppearanceSection(ko)", koAppearance, themeLibraryTokens());

    setWebLocalePreference("en");
    expect(getLocale()).toBe("en");
    const enAppearance = renderToStaticMarkup(<AppearanceSection />);
    expect(enAppearance).toContain("Language");
    expect(enAppearance).toContain("System");
    expect(enAppearance).toContain("한국어");
    expect(enAppearance).toContain("English");

    expect(matchSections(SECTIONS, "언어").map((s) => s.id)).toEqual(["appearance", "voice"]);
    expect(matchSections(SECTIONS, "터미널").map((s) => s.id)).toContain("terminal");
    expect(matchSections(SECTIONS, "단축키").map((s) => s.id)).toEqual(["keyboard", "keybindings"]);
    const langHits = matchSettings("언어");
    const langHit = langHits.find((h) => h.anchor === "appearance-language");
    expect(langHit).toBeDefined();
    if (langHit !== undefined) {
      const koHit = localizedSettingHit(langHit, "ko");
      expect(koHit.title).toBe("언어");
    }
  });

  test("independent rendered-DOM sweep in ko mode detects 0 English leaks across UI, Settings, Approval, Browser, Palette, Terminal, Crash, and Voice", () => {
    setWebLocalePreference("ko");

    const uiMarkup = renderToStaticMarkup(
      <div>
        <StatusChip status="working" />
        <StatusChip status="blocked" />
        <StatusChip status="done" />
        <StatusChip status="idle" />
        <StatusChip status="unknown" />
        <StatusIndicator status="blocked" />
        <WaitingKeysCard
          prompt="계속 진행할까요?"
          keys={[{ key: "y", label: "y", name: "예" }]}
          pressed={undefined}
          failed={false}
          onPress={noop}
        />
        <AgentCard
          agent={{ id: "a1", name: "에이전트1", status: "blocked", age: "<1m", space: "작업공간" }}
          parentName="상위"
        />
        <AgentFold name="상위" folded count={2} blocked={1} urgency="blocked" onToggle={noop} />
        <ApprovalBanner
          prompt={{
            agent: "Claude",
            kind: "permission",
            asks: "실행 요청",
            question: "실행할까요?",
            command: "ls -la",
            body: "",
            context: [],
            files: [],
            multi: false,
            options: [{ id: "1", label: "허용", keys: ["1"], declines: false, typed: false }],
          }}
          state={{ kind: "waiting" }}
        />
        <ApprovalBanner
          prompt={{
            agent: "Claude",
            kind: "permission",
            asks: "실행 요청",
            question: "실행할까요?",
            command: "ls -la",
            body: "",
            context: [],
            files: [],
            multi: false,
            options: [],
          }}
          state={{ kind: "stale" }}
        />
        <CommandPalette commands={[{ id: "c1", label: "새 탭", group: "작업" }]} defaultQuery="없는명령" />
        <VoiceStrip state={{ kind: "consent", device: true }} target="셸" language="한국어" />
        <VoiceStrip state={{ kind: "preparing" }} target="셸" language="한국어" />
        <VoiceStrip
          state={{ kind: "listening", seconds: 3, heard: true, text: "안녕" }}
          target="셸"
          language="한국어"
        />
        <VoiceStrip state={{ kind: "transcribing", seconds: 1 }} target="셸" language="한국어" />
        <VoiceStrip state={{ kind: "ready", transcript: "테스트" }} target="셸" language="한국어" />
        <VoiceStrip state={{ kind: "error", reason: "permission" }} target="셸" language="한국어" />
        <VoiceServerConsent language="한국어" onCancel={noop} onSoniox={noop} onServer={noop} />
        <TelemetryConsentDialog
          open
          privacyUrl="https://doriterm.com/privacy"
          telemetryUrl="https://doriterm.com/telemetry"
          onSubmit={noop}
          onDeclineAll={noop}
        />
        <ThemeBrowser
          options={[
            { id: "nord", name: "Nord", source: "arcticicestudio", theme: resolveTheme(BUILTIN_PALETTES.nord) },
          ]}
          dark="nord"
          light="nord"
          defaultKind="dark"
          onPick={noop}
        />
        <EmptyState title="비어 있음" description="항목이 없습니다" />
        <Notice tone="info" title="안내">
          내용
        </Notice>
        <ExtraKeysBar onKey={noop} onPad={noop} onPaste={noop} onReturn={noop} />
        <DirectionPad onKey={noop} />
      </div>,
    );
    assertNoEnglishDomLeaks("packages/ui(ko)", uiMarkup);

    const findBarMarkup = renderToStaticMarkup(
      <FindBar
        query="검색"
        onQueryChange={noop}
        result={{ current: 0, total: 2 }}
        onNext={noop}
        onPrevious={noop}
        onClose={noop}
      />,
    );
    assertNoEnglishDomLeaks("FindBar(ko)", findBarMarkup, new Set(["error"]));

    const webMarkup = renderToStaticMarkup(
      <div>
        <AppearanceSection />
        <LinksSection />
        <BrowserBar
          address="http://localhost:3000"
          via="studio-box"
          live
          loading={false}
          canGoBack
          canGoForward={false}
          onAddress={noop}
          onSubmit={noop}
          onCommand={noop}
        />
        <PasteDialog paste={{ text: "줄1\n줄2" }} onPaste={noop} onCancel={noop} />
        <Ended closeLabel="닫기" onClose={noop} />
        <Unopened why="연결에 실패했습니다" onRetry={noop} />
        <InteractionTimingsPanel className="" />
        <ReattachCountsPanel className="" />
        <CrashScreen error="오류 발생" onRetry={noop} />
        <RegionCrash title="영역 오류" error="세부 오류" onRetry={noop} />
        <VoiceDock
          voice={{
            state: { kind: "unavailable", why: "unsupported" },
            unavailable: "unsupported",
            toggle: noop,
            dictation: {
              state: { kind: "idle" },
              close: noop,
              stop: noop,
              start: async () => {},
              allowService: async () => {},
              keepOnDevice: async () => {},
              useServer: noop,
              chooseSoniox: async () => {},
              edit: noop,
              take: () => null,
            } as never,
          }}
          target="셸"
          onType={noop}
          onClose={noop}
        />
      </div>,
    );
    const webExtraAllow = new Set(themeLibraryTokens());
    webExtraAllow.add("string");
    assertNoEnglishDomLeaks("apps/web(ko)", webMarkup, webExtraAllow);

    const dashboardSnapshot = {
      v: 1 as const,
      sourceId: "omo-1",
      sessionId: "세션-1",
      selectedLeafId: "leaf-1",
      branchEntryIds: ["leaf-1"],
      todo: {
        availability: "current" as const,
        phases: [{ name: "1단계", tasks: [{ content: "할 일 테스트", status: "in_progress" as const }] }],
        ask: null,
        sourceEntryId: "leaf-1",
        counts: { total: 1, closed: 0, open: 1, completed: 0, dropped: 0, inProgress: 1, pending: 0 },
        phaseSummaries: [],
        target: {
          phaseIndex: 0,
          taskIndex: 0,
          phaseName: "1단계",
          key: "k1",
          content: "할 일 테스트",
          status: "in_progress" as const,
        },
        skippedMalformedLines: 0,
      },
      dag: {
        runs: [
          {
            runId: "r1",
            runKey: "k1",
            name: "실행 그래프",
            status: "완료",
            createdAt: "2026-12-14",
            updatedAt: "2026-12-14",
            nodes: [{ id: "n1", label: "노드", state: "completed" as const, attempt: 1 }],
            edges: [],
            layers: [[{ id: "n1", label: "노드", state: "completed" as const, attempt: 1 }]],
            cycleIsolated: false,
          },
        ],
        limited: false,
        skippedMalformedFiles: 0,
        skippedForeignRuns: 0,
        skippedUnsupportedSchema: 0,
      },
      workers: {
        workers: [{ id: "w1", parentSessionId: "세션-1", description: "워커 작업", status: "완료" }],
        limited: false,
        skippedMalformedFiles: 0,
      },
      collab: {
        cards: [
          {
            id: "c1",
            kind: "ask" as const,
            entryId: "e1",
            leafId: "leaf-1",
            summary: "협업 질의",
            ok: true,
            reply: { summary: "응답", ok: true, latencyMs: 10 },
          },
        ],
        advisor: { state: "on" as const, jobId: "j1", consults: 1, stops: 0, lastAt: "2026-12-14", limited: false },
        limited: false,
        totalMatched: 1,
        skippedMalformedLines: 0,
      },
      revision: 1,
      capturedAt: 1_700_000_000_000,
    };
    const dashboardDesktopKo = renderToStaticMarkup(
      <DashboardPane
        binding={{ v: 1, sourceCoreId: "c1", sourceId: "s1", sessionId: "세션-1" }}
        snapshot={dashboardSnapshot}
        viewportWidth={1440}
      />,
    );
    assertNoEnglishDomLeaks("DashboardPane-desktop(ko)", dashboardDesktopKo);
    const dashboardPhoneKo = renderToStaticMarkup(
      <DashboardPane
        binding={{ v: 1, sourceCoreId: "c1", sourceId: "s1", sessionId: "세션-1" }}
        snapshot={dashboardSnapshot}
        viewportWidth={390}
      />,
    );
    assertNoEnglishDomLeaks("DashboardPane-phone(ko)", dashboardPhoneKo);

    const stubConn = {
      call: () => Promise.resolve({ templates: [] }),
      hello: { core: { id: "c1", name: "스튜디오" } },
    } as unknown as HcConnection;
    const noopPanelActions: PanelActions = {
      closePanel: noop,
      setPanelProps: noop,
      show: noop,
      showBeside: noop,
      spaceOf: () => undefined,
      placeOf: () => undefined,
      editLayout: () => Promise.resolve(false),
      openPanel: () => Promise.resolve(false),
      answerGrant: noop,
      takeBack: noop,
    };
    const newTabMenuKo = renderToStaticMarkup(<span>{WORKSPACE_KO["newTabMenu.dashboardTab"]}</span>);
    assertNoEnglishDomLeaks("NewTabMenu-dashboard(ko)", newTabMenuKo);

    const dashBindingA = { v: 1, sourceCoreId: "c1", sourceId: "소스-1", sessionId: "세션-1" } as const;
    const dashBindingB = { v: 1, sourceCoreId: "c1", sourceId: "소스-2", sessionId: "세션-2" } as const;
    const phoneDashLiveKo = renderToStaticMarkup(
      phoneSectionView({
        layout: {
          ...baseLayout,
          tabs: [
            { ...baseTab, panes: [{ id: "p-dash", address: null, mod: PANEL_MODS.dashboard, props: dashBindingA }] },
          ],
        },
        section: "dashboard",
        connection: stubConn,
        actions: noopPanelActions,
        onBack: noop,
        dashboardSources: [{ binding: dashBindingA }, { binding: dashBindingB }],
      }),
    );
    assertNoEnglishDomLeaks("PhoneDashboardSection-live(ko)", phoneDashLiveKo);

    const phoneDashEmptyKo = renderToStaticMarkup(
      phoneSectionView({
        layout: baseLayout,
        section: "dashboard",
        connection: stubConn,
        actions: noopPanelActions,
        onBack: noop,
      }),
    );
    assertNoEnglishDomLeaks("PhoneDashboardSection-empty(ko)", phoneDashEmptyKo);

    for (const section of SECTIONS) {
      assertNoEnglishDomLeaks("sectionLabel", `<span>${sectionLabel(section.id, "ko")}</span>`);
      assertNoEnglishDomLeaks("sectionGroupLabel", `<span>${sectionGroupLabel(section.group, "ko")}</span>`);
    }
    for (const kind of ["web", "email", "file"] as const) {
      for (const target of ["open", "pane", "ask", "copy"] as const) {
        assertNoEnglishDomLeaks("targetLabel", `<span>${targetLabel(kind, target, true)}</span>`);
        assertNoEnglishDomLeaks("targetLabel", `<span>${targetLabel(kind, target, false)}</span>`);
      }
    }
    const menuItems = terminalMenuEntries({
      selection: "x",
      readOnly: false,
      keymap: resolveKeymap("other", new Map()),
      platform: "other",
      locale: "ko",
    });
    for (const entry of menuItems) {
      if (entry.kind === "item") {
        assertNoEnglishDomLeaks("terminalMenuEntries", `<span>${entry.label}</span>`);
      }
    }
  });

  test("negative mutant: raw unlocalized English JSX label in a rendered dialog fails DOM English-leak sweep", () => {
    setWebLocalePreference("ko");
    const mutantMarkup = renderToStaticMarkup(
      <div role="dialog" aria-label="Confirm action">
        <h2>Unsaved changes</h2>
        <p>Continue anyway without saving?</p>
        <button type="button">Cancel</button>
        <button type="button">Proceed</button>
      </div>,
    );
    expect(() => assertNoEnglishDomLeaks("mutant-dialog", mutantMarkup)).toThrow(
      /Unexpected English DOM leak\(s\) in ko mode.*Confirm action.*Proceed/s,
    );
  });
});
