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
  "attribute-not-user-facing",
  "blank",
  "css-class",
  "dynamic",
  "enum-or-id",
  "error-message",
  "file-path",
  "jsx-punctuation",
  "log",
  "log-key",
  "module-specifier",
  "not-in-ui-context",
  "protocol-constant",
  "punctuation-or-number",
  "regex",
  "terminal-bytes",
  "url",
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
      "attribute-not-user-facing",
      "css-class",
      "enum-or-id",
      "file-path",
      "log",
      "module-specifier",
      "protocol-constant",
      "regex",
      "terminal-bytes",
      "url",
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
