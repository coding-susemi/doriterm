import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import {
  collectInventory,
  extractSource,
  InventoryParseError,
  type SurfaceId,
  type UiStringCandidate,
  type UiStringInventory,
} from "./i18n-inventory.ts";

const ROOT = join(import.meta.dir, "..");
// One extraction for the whole file: the inventory is deterministic, and every assertion reads the same snapshot.
const inventory: UiStringInventory = collectInventory(ROOT);

const EXCLUSION_REASONS = new Set([
  "accelerator",
  "action-id",
  "android-resource-id",
  "attribute-not-user-facing",
  "blank",
  "cache-key",
  "comparison-value",
  "css-class",
  "css-selector",
  "css-value",
  "dynamic",
  "electron-item-type",
  "electron-role",
  "enum-member",
  "enum-or-id",
  "error-message",
  "event-name",
  "file-path",
  "guide-step-id",
  "jsx-punctuation",
  "log",
  "log-key",
  "menu-id",
  "module-specifier",
  "not-in-ui-context",
  "object-key",
  "protocol-constant",
  "punctuation-or-number",
  "regex",
  "switch-case",
  "terminal-bytes",
  "documentation",
  "type-literal",
  "url",
  "vector-path",
]);

const FILE_REASONS = new Set(["tests-fixtures", "generated-types", "non-source-extension", "non-native-source"]);

const spanKey = (path: string, start: number, end: number): string => `${path}:${String(start)}:${String(end)}`;

function enumerate(root: string, directory: string, found: string[] = []): string[] {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const absolute = join(directory, entry.name);
    if (entry.isDirectory()) enumerate(root, absolute, found);
    else if (entry.isFile()) found.push(relative(root, absolute).split(sep).join("/"));
  }
  return found;
}

function candidates(text: string, surface?: SurfaceId): readonly UiStringCandidate[] {
  return inventory.candidates.filter(
    (candidate) => candidate.text === text && (surface === undefined || candidate.surface === surface),
  );
}

function hasKind(kind: string): boolean {
  return inventory.candidates.some((candidate) => candidate.kind === kind);
}

describe("coverage", () => {
  test("every file under the requested surfaces is visited or carries an explicit file rule", () => {
    const requested = new Map(inventory.requestedSurfaces.map((surface) => [surface.name, surface]));
    expect([...requested.keys()]).toEqual([
      "apps/web/src",
      "packages/ui/src",
      "apps/desktop/src",
      "apps/web/src/sw.ts",
      "apps/mobile",
      "settings words + Electron menu/shell-menu labels",
    ]);

    const roots = ["apps/web/src", "packages/ui/src", "apps/desktop/src", "apps/mobile"];
    const expected = roots.flatMap((root) => enumerate(ROOT, join(ROOT, root))).toSorted();
    const actual = inventory.files.map((file) => file.path).toSorted();
    expect(actual).toEqual(expected);
    expect(actual).toHaveLength(inventory.totals.files);

    for (const surface of inventory.requestedSurfaces) {
      expect(surface.files).toBeGreaterThan(0);
      expect(surface.scanned).toBeGreaterThan(0);
      expect(surface.candidates).toBeGreaterThan(0);
    }
    expect(requested.get("apps/web/src/sw.ts")?.surfaces).toEqual(["web-service-worker"]);
    expect(requested.get("apps/mobile")?.roots).toEqual(["apps/mobile"]);
  });

  test("every scanned file is recorded once and every excluded file names a rule reason", () => {
    const paths = new Set<string>();
    for (const file of inventory.files) {
      expect(paths.has(file.path)).toBe(false);
      paths.add(file.path);
      expect(file.path.includes("\\")).toBe(false);
      expect(file.path.startsWith("/")).toBe(false);
      if (file.status === "excluded") {
        expect(file.reason).toBeDefined();
        expect(FILE_REASONS.has(file.reason ?? "")).toBe(true);
        expect(file.candidates).toBe(0);
        expect(file.exclusions).toBe(0);
      } else {
        expect(file.reason).toBeUndefined();
        expect(file.candidates + file.exclusions).toBeGreaterThanOrEqual(0);
      }
    }
    expect(inventory.totals.scanned + inventory.totals.excludedFiles).toBe(inventory.totals.files);
    expect(inventory.totals.scanned).toBeGreaterThan(500);
    expect(inventory.totals.excludedFiles).toBeGreaterThan(100);
  });
});

describe("classification", () => {
  test("every candidate belongs to a scanned file and is classified exactly once", () => {
    const files = new Map(inventory.files.map((file) => [file.path, file]));
    const keys = new Set<string>();
    for (const candidate of inventory.candidates) {
      const key = `${candidate.path}:${String(candidate.start)}:${candidate.kind}`;
      expect(keys.has(key)).toBe(false);
      keys.add(key);
      expect(candidate.text).not.toBe("");
      expect(candidate.text.trim()).toBe(candidate.text);
      expect(candidate.line).toBeGreaterThan(0);
      expect(candidate.column).toBeGreaterThan(0);
      expect(files.get(candidate.path)?.status).toBe("scanned");
      expect(files.get(candidate.path)?.surface).toBe(candidate.surface);
    }
    expect(keys.size).toBe(inventory.candidates.length);

    const exclusionSpans = new Set(
      inventory.exclusions.map((exclusion) => spanKey(exclusion.path, exclusion.start, exclusion.end)),
    );
    for (const candidate of inventory.candidates) {
      expect(exclusionSpans.has(spanKey(candidate.path, candidate.start, candidate.end))).toBe(false);
    }
  });

  test("every exclusion has a known reason and the rule categories are all exercised", () => {
    for (const exclusion of inventory.exclusions) {
      expect(exclusion.reason).not.toBe("");
      expect(EXCLUSION_REASONS.has(exclusion.reason)).toBe(true);
      expect(exclusion.rule).not.toBe("");
    }
    for (const reason of [
      "accelerator",
      "action-id",
      "android-resource-id",
      "attribute-not-user-facing",
      "cache-key",
      "comparison-value",
      "css-class",
      "css-selector",
      "css-value",
      "electron-role",
      "enum-or-id",
      "event-name",
      "file-path",
      "guide-step-id",
      "log",
      "menu-id",
      "module-specifier",
      "object-key",
      "protocol-constant",
      "regex",
      "switch-case",
      "terminal-bytes",
      "type-literal",
      "url",
      "vector-path",
    ]) {
      expect(inventory.totals.byReason[reason] ?? 0).toBeGreaterThan(0);
    }
    expect(inventory.totals.byReason["comment"] ?? 0).toBeGreaterThan(0);
    expect(inventory.totals.comments).toBeGreaterThan(0);
    expect(inventory.files.some((file) => file.reason === "tests-fixtures")).toBe(true);
    expect(inventory.files.some((file) => file.reason === "generated-types")).toBe(true);
  });

  test("the required web, menu, settings, service-worker and native strings are all present", () => {
    expect(candidates("Open Doriterm to see what changed.", "web-service-worker")).toHaveLength(1);
    expect(candidates("Doriterm", "web-service-worker")).toHaveLength(1);
    expect(candidates("Allow", "web").some((candidate) => candidate.kind === "notification-action")).toBe(true);
    expect(candidates("Deny", "web").some((candidate) => candidate.kind === "notification-action")).toBe(true);
    expect(
      candidates("Delete my telemetry data", "web-settings").some(
        (candidate) => candidate.kind === "settings-row-title",
      ),
    ).toBe(true);
    expect(candidates("New Tab", "desktop-menus").some((candidate) => candidate.kind === "shell-menu-label")).toBe(
      true,
    );
    expect(candidates("Select Pane", "desktop-menus").some((candidate) => candidate.kind === "shell-menu-group")).toBe(
      true,
    );
    expect(candidates("An agent is waiting for your input.", "mobile")).toHaveLength(2);
    expect(
      candidates("An agent is waiting for your input.", "mobile").every(
        (candidate) => candidate.kind === "native-notice",
      ),
    ).toBe(true);
    expect(hasKind("jsx-text")).toBe(true);
    expect(hasKind("jsx-attribute")).toBe(true);
    expect(hasKind("action-label")).toBe(true);
    expect(hasKind("send-label")).toBe(true);
    expect(hasKind("object-group")).toBe(true);
    expect(hasKind("settings-section-word")).toBe(true);
    expect(hasKind("menu-key-label")).toBe(true);
    expect(candidates("Send ^A (line start)", "web").some((candidate) => candidate.kind === "send-label")).toBe(true);
    expect(candidates("Connection", "web").some((candidate) => candidate.kind === "object-group")).toBe(true);
  });

  test("rendered menu, component, guide, notice, settings, service-worker and Android copy are candidates", () => {
    for (const label of ["Command Palette…", "Default Text Size", "Bigger Text", "Smaller Text"]) {
      expect(
        candidates(label, "desktop-menus").filter(
          (candidate) => candidate.kind === "menu-label" && candidate.path.endsWith("/main/menu.ts"),
        ),
      ).toHaveLength(1);
    }
    expect(candidates("separator", "desktop-menus")).toHaveLength(0);
    expect(candidates("CommandOrControl+0", "desktop-menus")).toHaveLength(0);
    expect(candidates("app.zoom_reset", "desktop-menus")).toHaveLength(0);

    expect(
      candidates("Microphone access is off", "ui").some(
        (candidate) => candidate.kind === "copy-title" && candidate.path.endsWith("voice-copy.ts"),
      ),
    ).toBe(true);
    expect(
      candidates("Allow the microphone for Doriterm in the browser's site settings, then try again.", "ui").some(
        (candidate) => candidate.kind === "copy-body" && candidate.path.endsWith("voice-copy.ts"),
      ),
    ).toBe(true);
    expect(
      candidates("Pair this device", "web").some(
        (candidate) => candidate.kind === "guide-step-label" && candidate.path.endsWith("first-run-guide.ts"),
      ),
    ).toBe(true);
    expect(
      candidates("iOS removed this site's data", "web").some(
        (candidate) => candidate.kind === "jsx-expression-text" && candidate.path.endsWith("storage-mark-notice.tsx"),
      ),
    ).toBe(true);
    expect(
      candidates("Your machines and their terminals are untouched.", "web").some((candidate) =>
        candidate.path.endsWith("storage-mark-notice.tsx"),
      ),
    ).toBe(true);
    expect(
      candidates("Allow", "web").some(
        (candidate) => candidate.kind === "notification-action" && candidate.path.endsWith("notice-display.ts"),
      ),
    ).toBe(true);
    expect(candidates("wake lock", "web-settings").some((candidate) => candidate.kind === "settings-word")).toBe(true);
    expect(
      candidates("Control C", "web").some(
        (candidate) => candidate.kind === "special-key-name" && candidate.path.endsWith("keybar/catalog.ts"),
      ),
    ).toBe(true);
    expect(
      candidates("An agent finished its turn.", "mobile").some(
        (candidate) => candidate.kind === "native-notice" && candidate.path.endsWith("Notice.swift"),
      ),
    ).toBe(true);
    expect(
      candidates("Doriterm", "mobile").filter(
        (candidate) => candidate.kind === "android-string" && candidate.path.endsWith("res/values/strings.xml"),
      ),
    ).toHaveLength(2);

    for (const path of [
      "apps/desktop/src/main/menu.ts",
      "packages/ui/src/components/voice-copy.ts",
      "apps/web/src/pair/first-run-guide.ts",
      "apps/web/src/pair/storage-mark-notice.tsx",
      "apps/web/src/push/notice-display.ts",
      "apps/mobile/android/app/src/main/res/values/strings.xml",
      "apps/mobile/ios/App/Shared/Notice.swift",
    ]) {
      const file = inventory.files.find((entry) => entry.path === path);
      expect(file?.status).toBe("scanned");
      expect(file?.candidates).toBeGreaterThan(0);
    }
  });

  test("textContent, UI call arguments, rendered props, defaults and sentence-like copy are candidates", () => {
    const rendered: readonly (readonly [string, string])[] = [
      ["Update your browser", "apps/web/src/baseline.ts"],
      ["Enter the 8 characters the host shows.", "apps/web/src/pair/pair-step.tsx"],
      ["8 characters, letters and digits", "apps/web/src/pair/pair-step.tsx"],
      ["Give the key a label, e.g. Interrupt.", "apps/web/src/settings/custom-key-sheet.tsx"],
      ["Type what this key sends, e.g. Ctrl+C.", "apps/web/src/settings/custom-key-sheet.tsx"],
      ["Doriterm restarts to install it.", "apps/web/src/settings/update-row.tsx"],
      ["This page reloads to use it.", "apps/web/src/settings/update-row.tsx"],
      ["This browser", "apps/web/src/settings/devices-section.tsx"],
      ["This device", "apps/web/src/settings/devices-section.tsx"],
      ["Not in a mesh", "apps/web/src/settings/devices-section.tsx"],
      ["Connected through", "apps/web/src/settings/devices-section.tsx"],
      ["Other devices", "apps/web/src/settings/devices-section.tsx"],
      ["Gateway", "apps/web/src/settings/connection-section.tsx"],
      ["The /v1/hc address doriface-host prints.", "apps/web/src/settings/connection-section.tsx"],
      ["Printed by doriface-host --print-token.", "apps/web/src/settings/connection-section.tsx"],
      ["Connect through", "apps/web/src/settings/connection-section.tsx"],
      [
        "The relay works from anywhere and only forwards encrypted traffic.",
        "apps/web/src/settings/connection-section.tsx",
      ],
      [
        "Talks to doriface-host on this machine in plain text. For development only.",
        "apps/web/src/settings/connection-section.tsx",
      ],
      ["Pair a host", "apps/web/src/pair/first-run.tsx"],
      ["Moved to a new tab", "apps/web/src/workspace/use-terminal-drops.ts"],
      [
        "The keymap was saved by a newer version of Doriterm; it is left as it is.",
        "apps/web/src/keys/keymap-store.ts",
      ],
      ["herdr-core was not found on this computer.", "apps/web/src/desktop/host-start-copy.ts"],
      ["from this device", "apps/web/src/approval/approval-view.ts"],
    ];
    for (const [text, path] of rendered) {
      expect(
        inventory.candidates.filter((candidate) => candidate.text === text && candidate.path === path).length,
      ).toBeGreaterThan(0);
    }
    expect(hasKind("dom-text")).toBe(true);
    expect(hasKind("ui-call")).toBe(true);
    expect(hasKind("jsx-prop")).toBe(true);
    expect(hasKind("default-param")).toBe(true);
    expect(hasKind("sentence-like")).toBe(true);

    const uncoveredSentences = inventory.exclusions.filter(
      (exclusion) =>
        exclusion.reason === "not-in-ui-context" &&
        exclusion.text.includes(" ") &&
        exclusion.text.split(/\s+/u).filter(Boolean).length >= 3,
    );
    expect(uncoveredSentences).toEqual([]);
  });

  test("CSS values, selectors and cache keys are exclusions, not candidates", () => {
    const cssValues: readonly (readonly [string, string])[] = [
      ["0.25px currentColor", "apps/web/src/ghostty/render-css.ts"],
      ["1px solid var(--term-app-cursor, var(--term-cursor))", "apps/web/src/ghostty/render-css.ts"],
      ['`${size}px ${family} | ${defaultFamily} | ${cell ?? "font"}`', "apps/web/src/terminal/face-scales.ts"],
      ["`0 ${place.offset}px`", "apps/web/src/settings/key-bar-list.tsx"],
      ["`${props.offset}px 0`", "packages/ui/src/components/tab-item.tsx"],
      ["`0 ${reorder.offset}px`", "apps/web/src/workspace/machine-group.tsx"],
      ["`0 ${place.offset}px`", "apps/web/src/workspace/space-list.tsx"],
      ["0px 1px", "packages/ui/src/components/key-strip.tsx"],
      ["`${T} .term-row span`", "apps/web/src/ghostty/render-css.ts"],
      ['`${selector} {\\n${body.join("\\n")}\\n}\\n`', "apps/web/src/ghostty/render-css.ts"],
    ];
    for (const [text, path] of cssValues) {
      expect(inventory.candidates.filter((candidate) => candidate.text === text && candidate.path === path)).toEqual(
        [],
      );
      const exclusion = inventory.exclusions.find((entry) => entry.text === text && entry.path === path);
      expect(exclusion).toBeDefined();
      expect(["cache-key", "css-selector", "css-value"]).toContain(exclusion?.reason ?? "");
    }
  });
});

describe("determinism", () => {
  test("re-extraction over the same tree yields byte-identical JSON", () => {
    expect(JSON.stringify(collectInventory(ROOT))).toBe(JSON.stringify(inventory));
  });
});

describe("rejection", () => {
  test("corrupt JSX is rejected cleanly with a file and a line", () => {
    let thrown: unknown;
    try {
      extractSource("const Broken = () => <div><span></div>;", "corrupt/broken.tsx", "web");
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(InventoryParseError);
    expect((thrown as InventoryParseError).path).toBe("corrupt/broken.tsx");
    expect((thrown as InventoryParseError).line).toBe(1);
    expect((thrown as InventoryParseError).message).toContain("closing tag");
  });

  test("Android string resources keep labels and exclude ids", () => {
    const source = [
      '<?xml version="1.0" encoding="utf-8"?>',
      "<resources>",
      '    <string name="app_name">Doriterm</string>',
      '    <string name="package_name">dev.omo.doriface</string>',
      "</resources>",
    ].join("\n");
    const result = extractSource(source, "apps/mobile/android/app/src/main/res/values/strings.xml", "mobile");
    expect(result.candidates.map((candidate) => [candidate.text, candidate.kind])).toEqual([
      ["Doriterm", "android-string"],
    ]);
    expect(result.exclusions.some((exclusion) => exclusion.reason === "android-resource-id")).toBe(true);
  });

  test("a native scanner keeps sentences, drops paths, regexes and log lines", () => {
    const source = [
      "// a comment is not UI text",
      'let body = "An agent finished its turn."',
      'let path = "/?notice=abc"',
      'pattern: #"^\\\\{.*\\\\}$"#',
      'Log.w("a notice could not be opened", error)',
      'UNNotificationAction(identifier: "allow", title: "Allow")',
    ].join("\n");
    const result = extractSource(source, "apps/mobile/ios/App/Shared/Notice.swift", "mobile");
    expect(result.candidates.map((candidate) => candidate.text)).toEqual(["An agent finished its turn.", "Allow"]);
    expect(result.exclusions.some((exclusion) => exclusion.reason === "file-path")).toBe(true);
    expect(result.exclusions.some((exclusion) => exclusion.reason === "regex")).toBe(true);
    expect(result.exclusions.some((exclusion) => exclusion.reason === "log")).toBe(true);
  });
});
