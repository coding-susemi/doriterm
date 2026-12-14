#!/usr/bin/env bun
/**
 * The UI string inventory behind the Korean localization (plan Todo 2 / GAP-1/GAP-3): every string a person can read
 * in `apps/web/src`, `packages/ui/src`, `apps/desktop/src`, the service worker, the settings search rows, the Electron
 * menus and the native mobile sources, each with the file, line and JSX/object context it came from, plus an explicit
 * reason for every literal that is deliberately not UI text.
 *
 * TypeScript and TSX are parsed with the same `oxc-parser` the repository already installs, so JSX text,
 * user-visible attributes, conditional/rendered JSX expressions, Electron menu labels and component copy helpers are
 * found structurally rather than by a regex over source. Android's <string> resources are read as the one XML surface
 * that renders labels, and the native mobile files (which have no parser in this workspace) use a conservative literal
 * scanner: a string becomes a candidate only when it is a sentence or a single label in a notification/text context.
 * Everything else carries an explicit reason, with data values (types, object keys, switch cases, comparisons) named
 * instead of falling into the `not-in-ui-context` catch-all.
 *
 *   bun qa/i18n-inventory.ts --out C:/path/to/i18n-inventory.json
 *
 * The output is deterministic: files, candidates and exclusions are sorted by path and offset, it carries only
 * repository-relative paths, and re-extraction over the same tree yields byte-identical JSON.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { parseSync } from "oxc-parser";
import { extractAllSurfaceItems, validateExclusionsManifest, type SurfaceItemsSummary } from "./i18n-surface-items.ts";

export type SurfaceId = "web" | "web-service-worker" | "web-settings" | "ui" | "desktop" | "desktop-menus" | "mobile";

export interface UiStringCandidate {
  readonly path: string;
  readonly surface: SurfaceId;
  readonly line: number;
  readonly column: number;
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly kind: string;
  readonly context: string;
}

export interface UiStringExclusion {
  readonly path: string;
  readonly surface: SurfaceId;
  readonly line: number;
  readonly column: number;
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly reason: string;
  readonly rule: string;
}

export interface InventoryFile {
  readonly path: string;
  readonly surface: SurfaceId;
  readonly status: "scanned" | "excluded";
  /** Why the file was not scanned; absent for a scanned file. */
  readonly reason?: string;
  readonly candidates: number;
  readonly exclusions: number;
  readonly comments: number;
}

export interface InventorySurface {
  readonly id: SurfaceId;
  readonly roots: readonly string[];
  readonly files: readonly string[];
  readonly excludedFiles: readonly { readonly path: string; readonly reason: string }[];
  readonly scanned: number;
  readonly excluded: number;
  readonly candidates: number;
  readonly exclusions: number;
}

export interface RequestedSurface {
  readonly name: string;
  readonly surfaces: readonly SurfaceId[];
  readonly roots: readonly string[];
  readonly files: number;
  readonly scanned: number;
  readonly excluded: number;
  readonly candidates: number;
}

export interface UiStringInventory {
  readonly version: 1;
  readonly generatedBy: "qa/i18n-inventory.ts";
  readonly fileRules: readonly { readonly pattern: string; readonly reason: string }[];
  readonly surfaces: readonly InventorySurface[];
  readonly requestedSurfaces: readonly RequestedSurface[];
  readonly files: readonly InventoryFile[];
  readonly candidates: readonly UiStringCandidate[];
  readonly exclusions: readonly UiStringExclusion[];
  readonly unclassified_excluded: number;
  readonly surfaceItems: SurfaceItemsSummary;
  readonly totals: {
    readonly files: number;
    readonly scanned: number;
    readonly excludedFiles: number;
    readonly candidates: number;
    readonly exclusions: number;
    readonly comments: number;
    readonly byKind: Readonly<Record<string, number>>;
    readonly byReason: Readonly<Record<string, number>>;
  };
}

/** A source the parser or scanner cannot read: the inventory refuses to guess rather than silently omitting strings. */
export class InventoryParseError extends Error {
  override readonly name = "InventoryParseError";
  readonly path: string;
  readonly line: number;

  constructor(path: string, line: number, message: string) {
    super(`${path}:${line}: ${message}`);
    this.path = path;
    this.line = line;
  }
}

export interface ExtractResult {
  readonly candidates: readonly UiStringCandidate[];
  readonly exclusions: readonly UiStringExclusion[];
  readonly comments: number;
}

const SOURCE_EXTENSIONS: Readonly<Record<SurfaceId, readonly string[]>> = {
  web: [".ts", ".tsx"],
  "web-service-worker": [".ts"],
  "web-settings": [".ts"],
  ui: [".ts", ".tsx"],
  desktop: [".ts"],
  "desktop-menus": [".ts"],
  mobile: [".swift", ".java", ".kt"],
};

const ROOT_SURFACES: readonly { readonly root: string; readonly surfaces: readonly SurfaceId[] }[] = [
  { root: "apps/web/src", surfaces: ["web", "web-service-worker", "web-settings"] },
  { root: "packages/ui/src", surfaces: ["ui"] },
  { root: "apps/desktop/src", surfaces: ["desktop", "desktop-menus"] },
  { root: "apps/mobile", surfaces: ["mobile"] },
];

const SURFACE_ROOTS: Readonly<Record<SurfaceId, readonly string[]>> = {
  web: ["apps/web/src", "apps/web/index.html", "apps/web/vite.config.ts"],
  "web-service-worker": ["apps/web/src/push/notice-display.ts", "apps/web/src/sw.ts"],
  "web-settings": ["apps/web/src/settings/setting-rows.ts", "apps/web/src/settings/settings-search.ts"],
  ui: ["packages/ui/src"],
  desktop: ["apps/desktop/src"],
  "desktop-menus": ["apps/desktop/src/main/menu.ts", "apps/desktop/src/main/shell-menu.ts"],
  mobile: ["apps/mobile"],
};

const EXTRA_SURFACE_FILES: readonly { readonly path: string; readonly surface: SurfaceId }[] = [
  { path: "apps/web/index.html", surface: "web" },
  { path: "apps/web/vite.config.ts", surface: "web" },
];

const REQUESTED_SURFACES: readonly { readonly name: string; readonly surfaces: readonly SurfaceId[] }[] = [
  { name: "apps/web/src", surfaces: ["web", "web-service-worker", "web-settings"] },
  { name: "packages/ui/src", surfaces: ["ui"] },
  { name: "apps/desktop/src", surfaces: ["desktop", "desktop-menus"] },
  { name: "apps/web/src/sw.ts", surfaces: ["web-service-worker"] },
  { name: "apps/mobile", surfaces: ["mobile"] },
  { name: "settings words + Electron menu/shell-menu labels", surfaces: ["web-settings", "desktop-menus"] },
];

const FILE_RULES: readonly { readonly pattern: string; readonly reason: string }[] = [
  { pattern: "**/node_modules/**", reason: "dependency-sources" },
  { pattern: "**/dist/**", reason: "build-output" },
  {
    pattern: "**/*.{test,spec}.{ts,tsx,swift,java,kt}",
    reason: "tests-fixtures",
  },
  {
    pattern: "**/{test,tests,testing,__tests__,fixtures,__fixtures__}/**",
    reason: "tests-fixtures",
  },
  { pattern: "**/{__generated__,generated}/**", reason: "generated-types" },
  { pattern: "**/*.d.ts", reason: "generated-types" },
  {
    pattern: "**/*.{css,html,json,jsonl,map,svg,png,ico,woff,woff2,ttf,txt,md,yaml,yml}",
    reason: "non-source-extension",
  },
];

const USER_VISIBLE_ATTRIBUTES = new Set([
  "aria-label",
  "aria-description",
  "aria-placeholder",
  "aria-roledescription",
  "aria-valuetext",
  "alt",
  "label",
  "placeholder",
  "title",
]);

const COPY_FUNCTION_KEYS = new Set([
  "alt",
  "ariaDescription",
  "ariaLabel",
  "body",
  "description",
  "detail",
  "label",
  "message",
  "placeholder",
  "title",
]);

/**
 * Props and object fields whose value renders as text even though the name is not an HTML attribute: the settings
 * rows' `description`, a field's `hint` and `error`, and a failure's `cause` and `where` all reach the screen.
 */
const RENDERED_PROP_KEYS = new Set([
  "cause",
  "description",
  "error",
  "heading",
  "hint",
  "label",
  "message",
  "role-label",
  "roleLabel",
  "text",
  "title",
  "where",
]);

/** Calls that hand a person a message: their string arguments are copy, not code, unless a value pattern says otherwise. */
const UI_CALL_NAMES = new Set([
  "alert",
  "announce",
  "label",
  "notify",
  "row",
  "setError",
  "setFailure",
  "setFeedback",
  "setHint",
  "setMessage",
  "setNotice",
  "setSaid",
  "setStatus",
  "setToast",
  "showError",
  "showMessage",
  "showNotice",
  "showStatus",
  "showToast",
  "toast",
  "told",
]);
/** `label(icon, text)` and `row(id, title, description)` keep their first argument as the icon or id. */
const UI_CALL_SKIP_FIRST_ARG = new Set(["label", "row"]);

const OBJECT_LABEL_KEYS = new Set([
  "alt",
  "ariaDescription",
  "ariaLabel",
  "ariaPlaceholder",
  "ariaRoleDescription",
  "ariaValuetext",
  "body",
  "cause",
  "description",
  "detail",
  "error",
  "heading",
  "hint",
  "label",
  "message",
  "placeholder",
  "roleLabel",
  "text",
  "title",
  "where",
]);

const PUSH_BODY_FILES = /apps\/(?:web\/src\/(?:push\/|sw\.ts)|desktop\/src\/main\/notice\.ts|mobile\/)/;
const ANDROID_STRINGS = /(?:^|\/)res\/values[^/]*\/strings\.xml$/;
const MENU_SOURCE = /apps\/desktop\/src\/main\/(?:menu|shell-menu)\.ts$/;
const FIRST_RUN_GUIDE = "apps/web/src/pair/first-run-guide.ts";
const ENUM_PROPERTY_KEYS = new Set([
  "kind",
  "level",
  "mode",
  "role",
  "severity",
  "size",
  "state",
  "status",
  "tone",
  "type",
  "variant",
]);

const ANDROID_NON_UI_RESOURCE = new Set([
  "custom_url_scheme",
  "firebase_database_url",
  "gcm_defaultSenderId",
  "google_api_key",
  "google_app_id",
  "google_storage_bucket",
  "package_name",
  "project_id",
]);
const TEST_PATH = /(?:^|\/)(?:__tests__|__fixtures__|fixtures|test|tests|testing)\//;
const TEST_FILE = /\.(?:test|spec)\.(?:ts|tsx|swift|java|kt)$/;
const GENERATED_PATH = /(?:^|\/)(?:__generated__|generated)\//;
const NATIVE_EXTENSION = /\.(?:swift|java|kt)$/;
const ACTION_ID = /^[a-z][a-z0-9]*(?:[.:][a-z0-9]+)+$/;
const URL_TEXT = /^(?:[a-z][a-z0-9+.-]*:\/\/|mailto:|tel:|data:)/i;
const WINDOWS_PATH = /^(?:[A-Za-z]:[\\/]|\\\\[^\\]|\.{0,2}[\\/])/;
const POSIX_PATH = /^\/(?:[^\s/]+\/)+[^\s/]*$/;
const FILE_NAME = /^[\w@.-]+\.(?:[a-z0-9]{1,8})$/i;
// oxlint-disable-next-line no-control-regex -- terminal ESC and C1 bytes are the literal class this inventory excludes
const TERMINAL_ESCAPE = /(?:\u001b|\u009b|\x1b|\\x1b|\\u001b|\[(?:\d{1,3}(?:;\d{1,3})*)?[A-Za-z])/;
const CSS_CLASS = /^(?:-{0,2}[a-z][a-z0-9-]*)(?:\s+-{0,2}[a-z][a-z0-9-]*)*$/;
const SVG_PATH = /^[Mm]\s*-?\d/u;
const CSS_DECLARATION = /^[a-z-]+\s*:\s*[^;]+;$/;
const LOG_KEY = /^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+$/;
const REGEXISH = /^(?:\^|\\[dDsSwWbB]|\(\?[:=!<]|\[[^\]]*\]|\$)/;
const PROTOCOL_CONSTANT = /(?:^|:)\s*(?:Content-Encoding|WebPush|Authorization|Bearer|content-type|sec-|x-[\w-]+)/i;
const HUMAN_LETTER = /\p{L}/u;

interface AstNode {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: unknown;
}

const isAstNode = (value: unknown): value is AstNode =>
  typeof value === "object" &&
  value !== null &&
  typeof Reflect.get(value, "type") === "string" &&
  typeof Reflect.get(value, "start") === "number" &&
  typeof Reflect.get(value, "end") === "number";

const compareText = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

function walk(
  node: AstNode,
  visit: (node: AstNode, parent: AstNode | undefined, key: string | undefined) => void,
  parent?: AstNode,
  key?: string,
): void {
  visit(node, parent, key);
  for (const [childKey, value] of Object.entries(node)) {
    if (childKey === "type" || childKey === "start" || childKey === "end") continue;
    if (Array.isArray(value)) {
      for (const item of value) if (isAstNode(item)) walk(item, visit, node, childKey);
    } else if (isAstNode(value)) {
      walk(value, visit, node, childKey);
    }
  }
}

const collapse = (text: string): string => text.replace(/\s+/gu, " ").trim();

const literalText = (node: AstNode): string | undefined => {
  const value = node["value"];
  return typeof value === "string" ? value : undefined;
};

const identifierName = (node: unknown): string | undefined => {
  if (!isAstNode(node)) return undefined;
  const name = node["name"];
  return typeof name === "string" ? name : undefined;
};

const propertyName = (node: AstNode): string | undefined => {
  const key = node["key"];
  if (!isAstNode(key)) return undefined;
  const name = key["name"];
  if (typeof name === "string") return name;
  return literalText(key);
};

const calleeName = (node: AstNode): string | undefined => {
  const callee = node["callee"];
  if (!isAstNode(callee)) return undefined;
  if (callee.type === "Identifier") return identifierName(callee);
  if (callee.type === "MemberExpression") {
    const property = callee["property"];
    if (!isAstNode(property)) return undefined;
    const name = property["name"];
    return typeof name === "string" ? name : literalText(property);
  }
  return undefined;
};

const objectProperty = (node: AstNode, name: string): AstNode | undefined => {
  if (node.type !== "ObjectExpression") return undefined;
  const properties = node["properties"];
  if (!Array.isArray(properties)) return undefined;
  for (const property of properties) {
    if (isAstNode(property) && property.type === "Property" && propertyName(property) === name) {
      const value = property["value"];
      return isAstNode(value) ? value : undefined;
    }
  }
  return undefined;
};

function lineStartsOf(source: string): number[] {
  const starts = [0];
  for (let index = 0; index < source.length; index += 1) if (source[index] === "\n") starts.push(index + 1);
  return starts;
}

function positionAt(starts: readonly number[], offset: number): { line: number; column: number } {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((starts[middle] ?? 0) <= offset) low = middle;
    else high = middle - 1;
  }
  const start = starts[low] ?? 0;
  return { line: low + 1, column: offset - start + 1 };
}

function variableInitializer(program: AstNode, name: string): AstNode | undefined {
  const body = program["body"];
  if (!Array.isArray(body)) return undefined;
  for (const statement of body) {
    if (!isAstNode(statement)) continue;
    let declarationStatement: AstNode | undefined;
    if (statement.type === "VariableDeclaration") declarationStatement = statement;
    if (statement.type === "ExportNamedDeclaration") {
      const inner = statement["declaration"];
      if (isAstNode(inner) && inner.type === "VariableDeclaration") declarationStatement = inner;
    }
    if (declarationStatement === undefined) continue;
    const declarations = declarationStatement["declarations"];
    if (!Array.isArray(declarations)) continue;
    for (const declaration of declarations) {
      if (!isAstNode(declaration)) continue;
      const id = declaration["id"];
      if (!isAstNode(id) || identifierName(id) !== name) continue;
      const init = declaration["init"];
      return isAstNode(init) ? init : undefined;
    }
  }
  return undefined;
}

function looksLikeRegex(text: string): boolean {
  if (text.startsWith('#"') || text.endsWith('"#')) return true;
  if (REGEXISH.test(text) && !HUMAN_LETTER.test(text.replace(/\\[A-Za-z]/gu, ""))) return true;
  return text.includes("\\d") || text.includes("\\p{") || text.includes("[A-Za-z0-9");
}

function looksLikeUrl(text: string): boolean {
  const value = text.trim();
  // A sentence that mentions a URL (or a ws:// address) is copy, not a URL value.
  return URL_TEXT.test(value) || value.startsWith("//") || (value.includes("://") && !/\s/u.test(value));
}

function looksLikePath(text: string, path: string): boolean {
  if (WINDOWS_PATH.test(text) || POSIX_PATH.test(text)) return true;
  if (text.startsWith("/?") || text.startsWith("/#")) return true;
  if (text.includes("\\") && !text.includes(" ")) return true;
  if (FILE_NAME.test(text) && !text.includes(" ")) return true;
  if (text.startsWith("./") || text.startsWith("../") || text.startsWith("~/")) return true;
  return path.endsWith(".css") && text.includes("(");
}

function looksLikeEnumOrId(text: string): boolean {
  const value = text.trim();
  if (value === "") return false;
  if (ACTION_ID.test(value)) return true;
  if (/^[A-Z][A-Z0-9_]*(?:\.[A-Z0-9_]+)*$/.test(value)) return true;
  if (/^[a-z][a-z0-9]*(?:[._:-][a-z0-9]+)+$/i.test(value) && !value.includes(" ")) return true;
  if (/^(?:aria|data|role|aria-[\w-]+)$/.test(value)) return true;
  if (/^#[0-9a-f]{3,8}$/i.test(value)) return true;
  if (/^(?:https?|ws|wss):?$/.test(value)) return true;
  return false;
}

const CSS_UNIT_VALUE = /(?:^|[\s,:(])(?:-?(?:\d+(?:\.\d+)?|\.\d+))(?:px|rem|em|vh|vw|dvh|dvw|ch)(?=$|[\s),;])/iu;
const CSS_VAR_VALUE = /\bvar\(--/u;
const CSS_FUNCTION_VALUE =
  /(?:^|[\s(])(?:calc|clamp|min|max|round|color-mix|linear-gradient|radial-gradient|conic-gradient)\(/iu;
const CSS_COLOR_VALUE = /^(?:transparent|currentcolor)$/iu;
const CSS_BLOCK_VALUE = /^[^{}]*\{[^{}]*\}$/u;
const CSS_SELECTOR_VALUE = /(?:^|[\s,])(?:[.#][a-z_-][\w-]*|\[[a-z-]+(?:[~|^$*]?=)?[^\]\s]*\])/iu;
const CSS_PSEUDO_SELECTOR = /::?[a-z-]+\(/iu;
const UTILITY_CLASS_TOKEN = /^[a-z[\]!&(@-][\w:./[\]()&!%#@>,-]*$/u;
const UTILITY_CLASS_HINT =
  /(?:^|:)-?(?:absolute|relative|fixed|sticky|block|inline|flex|grid|contents|hidden|visible|invisible|truncate|overflow-|size-|w-|h-|min-|max-|m[-xytrbl]?-|p[-xytrbl]?-|gap-|space-|text-|font-|leading-|tracking-|bg-|border|rounded|shadow|opacity-|z-|top-|bottom-|left-|right-|inset-|items-|justify-|self-|place-|col-|row-|aspect-|object-|cursor-|select-|pointer-|touch-|transition|duration-|ease-|animate-|transform|translate-|scale-|rotate-|origin-|fill-|stroke-|outline-)/u;

function looksLikeCss(text: string): boolean {
  const value = text.trim();
  if (value.startsWith("--") || value.startsWith("tw-") || value.startsWith("bg-") || value.startsWith("text-")) {
    return true;
  }
  if (CSS_DECLARATION.test(value)) return true;
  return CSS_CLASS.test(value) && value.includes("-") && !value.includes(" ");
}

/** A CSS value rather than copy: custom properties, colors, dimension units and declaration blocks. */
function looksLikeCssValue(text: string): boolean {
  const value = text.trim();
  return (
    CSS_VAR_VALUE.test(value) ||
    CSS_FUNCTION_VALUE.test(value) ||
    CSS_COLOR_VALUE.test(value) ||
    CSS_UNIT_VALUE.test(value) ||
    CSS_BLOCK_VALUE.test(value)
  );
}

/** A selector rather than copy: `.term-row span`, `[data-split="true"]`, `:is(...)` and their peers. */
function looksLikeCssSelector(text: string): boolean {
  return CSS_SELECTOR_VALUE.test(text) || CSS_PSEUDO_SELECTOR.test(text);
}

/** A Tailwind-style class list rather than a sentence: two vocabulary tokens among lowercase hyphenated tokens. */
function looksLikeUtilityClassList(text: string): boolean {
  const tokens = collapse(text).split(" ");
  if (tokens.length < 3) return false;
  if (!tokens.every((token) => UTILITY_CLASS_TOKEN.test(token))) return false;
  return tokens.filter((token) => UTILITY_CLASS_HINT.test(token)).length >= 2;
}

function looksLikeLogKey(text: string): boolean {
  return LOG_KEY.test(text.trim()) && !HUMAN_LETTER.test(text.replace(/\.[a-z0-9_]+$/u, ""));
}

/** The literal text a template renders, with each interpolation replaced by `X` and escape sequences as spaces. */
function templateProbe(raw: string): string {
  return collapse(
    raw
      .slice(1, -1)
      .replace(/\$\{[^}]*\}/gu, "X")
      .replace(/\\[nrt]/gu, " "),
  );
}

/** A template key such as `${size}px ${family} | ${defaultFamily}`: many slots and a `|` separator, never copy. */
function looksLikeCacheKey(raw: string, probe: string): boolean {
  return (raw.match(/\$\{/gu) ?? []).length >= 2 && probe.includes("|");
}

/**
 * Explicit non-UI value patterns: URLs, paths, regexes, protocol constants, SVG data, CSS values/selectors/class
 * lists, log keys and enum/action ids. A candidate never takes one, and an exclusion names it.
 */
function nonUiReasonOf(text: string, path: string): string | undefined {
  const value = collapse(text);
  if (looksLikeUrl(value)) return "url";
  if (looksLikeRegex(value)) return "regex";
  if (looksLikePath(value, path)) return "file-path";
  if (PROTOCOL_CONSTANT.test(value)) return "protocol-constant";
  if (SVG_PATH.test(value)) return "vector-path";
  if (looksLikeCssValue(value)) return "css-value";
  if (looksLikeCssSelector(value)) return "css-selector";
  if (looksLikeCss(value) || looksLikeUtilityClassList(value)) return "css-class";
  if (looksLikeLogKey(value)) return "log-key";
  if (looksLikeEnumOrId(value)) return "enum-or-id";
  return undefined;
}

/** A template whose probe is a CSS value, a selector or a cache key renders no copy. */
function looksLikeTemplateNonUi(raw: string, probe: string): boolean {
  if (looksLikeCacheKey(raw, probe)) return true;
  if (/\$\{[^}]*\}\s*(?:px|rem|em)\b/u.test(raw)) return true;
  return looksLikeCssValue(probe) || looksLikeCssSelector(probe) || looksLikeUtilityClassList(probe);
}

/**
 * A display sentence or capitalized multi-word label in an object/array value. Lowercase code values, CSS utility
 * strings, SVG path data, paths, URLs, regexes and enum/action ids are not copy even when they contain spaces.
 */
function looksLikeUiCopy(text: string, path: string): boolean {
  const value = collapse(text);
  if (value.length < 3 || !HUMAN_LETTER.test(value)) return false;
  if (nonUiReasonOf(value, path) !== undefined) return false;
  if (!/^[\p{Lu}\p{Lt}0-9]/u.test(value)) return false;
  return value.split(/\s+/u).filter(Boolean).length >= 2;
}

/**
 * Copy in a rendered slot: a capitalized label of any length, or a lowercase sentence of three or more words.
 * Taglines such as "from this device" and causes such as "herdr-core was not found on this computer." are copy.
 */
function looksLikeUiText(text: string, path: string): boolean {
  const value = collapse(text);
  if (value.length < 2 || !HUMAN_LETTER.test(value)) return false;
  if (nonUiReasonOf(value, path) !== undefined) return false;
  const words = value.split(/\s+/u).filter(Boolean);
  return words.length >= 3 || /^[\p{Lu}\p{Lt}0-9]/u.test(value);
}

/** Any string a UI call is handed, unless the value itself is code: URL, path, selector, CSS, key or enum. */
function looksLikeCallCopy(text: string, path: string): boolean {
  const value = collapse(text);
  if (value === "" || !HUMAN_LETTER.test(value)) return false;
  return nonUiReasonOf(value, path) === undefined;
}

/** A lowercase or capitalized sentence of three or more words in a plain string literal. */
function looksLikeSentenceLike(text: string, path: string): boolean {
  const value = collapse(text);
  if (!value.includes(" ") || !HUMAN_LETTER.test(value)) return false;
  if (value.split(/\s+/u).filter(Boolean).length < 3) return false;
  return nonUiReasonOf(value, path) === undefined;
}

function classifyNonCandidate(text: string, path: string, parent: AstNode | undefined, node?: AstNode): string {
  const value = text.trim();
  if (value === "") return "blank";
  if (looksLikeCssValue(value)) return "css-value";
  if (looksLikeCssSelector(value)) return "css-selector";
  if (looksLikeCss(value) || looksLikeUtilityClassList(value)) return "css-class";
  if (TERMINAL_ESCAPE.test(text)) return "terminal-bytes";
  if (SVG_PATH.test(value)) return "vector-path";
  if (/^(?:#|\||\(|\*)/u.test(value) && value.includes(" ")) return "documentation";
  if (looksLikeUrl(value)) return "url";
  if (looksLikeRegex(value)) return "regex";
  if (node !== undefined && parent !== undefined) {
    if (parent.type === "TSLiteralType") return "type-literal";
    if (parent.type === "TSEnumMember") return "enum-member";
    if (parent.type === "Property") {
      if (parent["key"] === node) return "object-key";
      const key = propertyName(parent);
      if (parent["value"] === node && key !== undefined && ENUM_PROPERTY_KEYS.has(key)) return "enum-or-id";
    }
    if (parent.type === "SwitchCase" && parent["test"] === node) return "switch-case";
    if (parent.type === "ImportExpression") return "module-specifier";
    if (
      parent.type === "BinaryExpression" &&
      /^(?:===|!==|==|!=|>=|<=|>|<)$/u.test(String(parent["operator"])) &&
      (parent["left"] === node || parent["right"] === node)
    )
      return "comparison-value";
    if (parent.type === "CallExpression" || parent.type === "NewExpression") {
      const name = calleeName(parent);
      const callee = parent["callee"];
      const property = isAstNode(callee) && callee.type === "MemberExpression" ? callee["property"] : undefined;
      const method = isAstNode(property) ? identifierName(property) : undefined;
      const args = parent["arguments"];
      if (
        (method === "addEventListener" || method === "removeEventListener") &&
        Array.isArray(args) &&
        args[0] === node
      )
        return "event-name";
      const object = isAstNode(callee) && callee.type === "MemberExpression" ? callee["object"] : undefined;
      if (identifierName(object) === "Reflect" && method === "get" && Array.isArray(args) && args[0] === node)
        return "object-key";
      if (name === "log" || name === "warn" || name === "error" || name === "info" || name === "debug") {
        return "log-key";
      }
      if (name === "Error" || name === "reject") return "error-message";
    }
  }
  if (
    parent !== undefined &&
    (parent.type === "ImportDeclaration" ||
      parent.type === "ExportAllDeclaration" ||
      parent.type === "ExportNamedDeclaration")
  )
    return "module-specifier";
  if (looksLikePath(value, path)) return "file-path";
  if (PROTOCOL_CONSTANT.test(value)) return "protocol-constant";
  if (looksLikeLogKey(value)) return "log-key";
  if (looksLikeEnumOrId(value)) return "enum-or-id";
  if (!HUMAN_LETTER.test(value)) return "punctuation-or-number";
  return "not-in-ui-context";
}

/** The Electron menus' roles, item types, ids and accelerators are code, not labels; name each reason explicitly. */
function menuLiteralExclusion(node: AstNode, parent: AstNode | undefined, path: string): string | undefined {
  if (!MENU_SOURCE.test(path) || parent === undefined) return undefined;
  const value = literalText(node)?.trim();
  if (value !== undefined && ACTION_ID.test(value)) return "action-id";
  if (parent.type === "Property" && parent["value"] === node) {
    const key = propertyName(parent);
    if (key === "role") return "electron-role";
    if (key === "type") return "electron-item-type";
    if (key === "id") return "menu-id";
    if (key === "accelerator") return "accelerator";
  }
  if (parent.type === "CallExpression") {
    const args = parent["arguments"];
    if (calleeName(parent) === "textItem" && Array.isArray(args)) {
      if (args[0] === node) return "menu-id";
      if (args[2] === node) return "accelerator";
      if (args[3] === node) return "action-id";
    }
  }
  if (parent.type === "ArrayExpression") {
    const elements = parent["elements"];
    if (Array.isArray(elements) && elements[0] === node) return "action-id";
  }
  return undefined;
}

/** The id half of the first-run guide's [id, label] steps is not copy; its label half becomes a candidate. */
function guideLiteralExclusion(node: AstNode, parent: AstNode | undefined, path: string): string | undefined {
  if (!path.endsWith(FIRST_RUN_GUIDE) || parent?.type !== "ArrayExpression") return undefined;
  const elements = parent["elements"];
  if (!Array.isArray(elements) || elements.length !== 2) return undefined;
  if (elements[0] !== node || !isAstNode(elements[1]) || elements[1].type !== "Literal") return undefined;
  return "guide-step-id";
}

const isConsoleCall = (node: AstNode | undefined): boolean => {
  if (node?.type !== "CallExpression") return false;
  const callee = node["callee"];
  if (!isAstNode(callee) || callee.type !== "MemberExpression") return false;
  const object = callee["object"];
  return isAstNode(object) && identifierName(object) === "console";
};

const spanKeyOf = (start: number, end: number): string => `${String(start)}:${String(end)}`;

function extractTs(source: string, path: string, surface: SurfaceId): ExtractResult {
  const parsed = parseSync(path, source, { sourceType: "module" });
  if (parsed.errors.length > 0) {
    const first = parsed.errors[0];
    const offset = first?.labels[0]?.start ?? 0;
    const starts = lineStartsOf(source);
    const { line } = positionAt(starts, offset);
    throw new InventoryParseError(path, line, first?.message ?? "TypeScript/JSX parse error");
  }
  const program = parsed.program as unknown as AstNode;
  const starts = lineStartsOf(source);
  const candidates = new Map<string, UiStringCandidate>();
  const exclusions = new Map<string, UiStringExclusion>();

  const addCandidate = (node: AstNode, text: string, kind: string, context: string): boolean => {
    const normalized = collapse(text);
    if (normalized === "" || !HUMAN_LETTER.test(normalized)) return false;
    const key = spanKeyOf(node.start, node.end);
    if (candidates.has(key)) return false;
    const { line, column } = positionAt(starts, node.start);
    candidates.set(key, {
      path,
      surface,
      line,
      column,
      start: node.start,
      end: node.end,
      text: normalized,
      kind,
      context,
    });
    return true;
  };

  const addExclusion = (node: AstNode, text: string, reason: string, rule: string): void => {
    const key = spanKeyOf(node.start, node.end);
    if (candidates.has(key) || exclusions.has(key)) return;
    const { line, column } = positionAt(starts, node.start);
    exclusions.set(key, {
      path,
      surface,
      line,
      column,
      start: node.start,
      end: node.end,
      text: collapse(text).slice(0, 160),
      reason,
      rule,
    });
  };

  const attributeNameOf = (node: AstNode): string | undefined => {
    const name = node["name"];
    if (!isAstNode(name)) return undefined;
    return identifierName(name);
  };

  const jsxTagOf = (node: AstNode | undefined): string | undefined => {
    if (node?.type !== "JSXElement") return undefined;
    const opening = node["openingElement"];
    if (!isAstNode(opening)) return undefined;
    const name = opening["name"];
    if (!isAstNode(name)) return undefined;
    return identifierName(name);
  };

  /**
   * Adds the strings an expression can render as JSX text or a user-visible attribute: literals, template literals,
   * the two arms of a conditional, the right side of &&, both sides of ||/?? and +, and a module constant referenced
   * from the JSX. Conditions and comparisons are never rendered and stay exclusions. Returns how many strings it added.
   */
  const addRenderedExpression = (
    root: AstNode,
    kind: string,
    context: string,
    seen = new Set<string>(),
    accept: (text: string) => boolean = () => true,
  ): number => {
    const visit = (node: AstNode): number => {
      switch (node.type) {
        case "Literal": {
          const text = literalText(node);
          if (text === undefined || !accept(text)) return 0;
          return addCandidate(node, text, kind, context) ? 1 : 0;
        }
        case "TemplateLiteral": {
          const raw = source.slice(node.start, node.end);
          const probe = templateProbe(raw);
          let countAdded = 0;
          if (!looksLikeTemplateNonUi(raw, probe) && accept(probe)) {
            if (addCandidate(node, raw, `${kind}-template`, context)) countAdded += 1;
          }
          const exprs = node["expressions"];
          if (kind === "jsx-attribute" && Array.isArray(exprs)) {
            for (const expr of exprs) {
              if (isAstNode(expr)) countAdded += visit(expr);
            }
          }
          return countAdded;
        }
        case "ConditionalExpression": {
          const consequent = node["consequent"];
          const alternate = node["alternate"];
          return (isAstNode(consequent) ? visit(consequent) : 0) + (isAstNode(alternate) ? visit(alternate) : 0);
        }
        case "LogicalExpression": {
          const left = node["left"];
          const right = node["right"];
          const rightAdded = isAstNode(right) ? visit(right) : 0;
          if (node["operator"] === "&&") return rightAdded;
          return (isAstNode(left) ? visit(left) : 0) + rightAdded;
        }
        case "BinaryExpression": {
          if (node["operator"] !== "+") return 0;
          const left = node["left"];
          const right = node["right"];
          return (isAstNode(left) ? visit(left) : 0) + (isAstNode(right) ? visit(right) : 0);
        }
        case "SequenceExpression": {
          const expressions = node["expressions"];
          const last = Array.isArray(expressions) ? expressions.at(-1) : undefined;
          return isAstNode(last) ? visit(last) : 0;
        }
        case "ArrayExpression": {
          const elements = node["elements"];
          if (!Array.isArray(elements)) return 0;
          return elements.reduce((sum, element) => sum + (isAstNode(element) ? visit(element) : 0), 0);
        }
        case "ParenthesizedExpression":
        case "ChainExpression":
        case "TSAsExpression":
        case "TSSatisfiesExpression":
        case "TSNonNullExpression": {
          const expression = node["expression"];
          return isAstNode(expression) ? visit(expression) : 0;
        }
        case "Identifier": {
          const name = identifierName(node);
          if (name === undefined || seen.has(name)) return 0;
          const initializer = variableInitializer(program, name);
          if (initializer === undefined) return 0;
          const next = new Set(seen);
          next.add(name);
          return addRenderedExpression(initializer, kind, context, next, accept);
        }
        default:
          return 0;
      }
    };
    return visit(root);
  };

  /** A copy helper such as `title: () => "..."` or `body: (language) => \`...\``: every returned string renders. */
  const addFunctionCopy = (fn: AstNode, key: string): void => {
    const body = fn["body"];
    if (!isAstNode(body)) return;
    const kind = `copy-${key}`;
    if (body.type !== "BlockStatement") {
      addRenderedExpression(body, kind, `copy.${key}`);
      return;
    }
    const visit = (node: AstNode): void => {
      if (
        node !== body &&
        (node.type === "ArrowFunctionExpression" ||
          node.type === "FunctionExpression" ||
          node.type === "FunctionDeclaration")
      )
        return;
      if (node.type === "ReturnStatement") {
        const argument = node["argument"];
        if (isAstNode(argument)) addRenderedExpression(argument, kind, `copy.${key}`);
        return;
      }
      for (const [childKey, value] of Object.entries(node)) {
        if (childKey === "type" || childKey === "start" || childKey === "end") continue;
        if (Array.isArray(value)) {
          for (const item of value) if (isAstNode(item)) visit(item);
        } else if (isAstNode(value)) {
          visit(value);
        }
      }
    };
    visit(body);
  };

  // First pass: structural candidates from JSX, label maps, settings rows and the app-specific label arrays.
  walk(program, (node, parent, parentKey) => {
    if (
      node.type === "JSXText" &&
      parent !== undefined &&
      (parent.type === "JSXElement" || parent.type === "JSXFragment")
    ) {
      const tag = jsxTagOf(parent);
      const text = literalText(node);
      if (text === undefined) return;
      if (tag === "style" || tag === "script") {
        addExclusion(node, text, "css-class", "jsx-style-text");
        return;
      }
      addCandidate(node, text, "jsx-text", `jsx.text<${tag ?? "element"}>`);
      return;
    }

    if (node.type === "JSXAttribute") {
      const name = attributeNameOf(node);
      if (name === undefined) return;
      const visibleText = USER_VISIBLE_ATTRIBUTES.has(name);
      const renderedProp = RENDERED_PROP_KEYS.has(name);
      if (!visibleText && !renderedProp) return;
      const kind = renderedProp && !visibleText ? "jsx-prop" : "jsx-attribute";
      const context = renderedProp && !visibleText ? `jsx.prop[${name}]` : `jsx.attribute[${name}]`;
      const accept = visibleText ? (): boolean => true : (text: string): boolean => looksLikeCallCopy(text, path);
      const value = node["value"];
      if (isAstNode(value) && value.type === "Literal") {
        const text = literalText(value);
        if (text !== undefined && accept(text)) addCandidate(value, text, kind, context);
      } else if (isAstNode(value) && value.type === "JSXExpressionContainer") {
        const expression = value["expression"];
        if (isAstNode(expression)) {
          const added = addRenderedExpression(expression, kind, context, new Set(), accept);
          if (added === 0) addExclusion(value, "<dynamic>", "dynamic", context);
        } else {
          addExclusion(value, "<dynamic>", "dynamic", context);
        }
      }
      return;
    }

    if (node.type === "JSXExpressionContainer") {
      // An attribute container is handled with its attribute: only user-visible attributes render, and the rest stay
      // attribute-not-user-facing instead of becoming JSX copy.
      if (parent?.type === "JSXAttribute") return;
      const expression = node["expression"];
      if (isAstNode(expression)) addRenderedExpression(expression, "jsx-expression-text", "jsx.expression");
      return;
    }

    if (
      node.type === "FunctionDeclaration" ||
      node.type === "ArrowFunctionExpression" ||
      node.type === "FunctionExpression"
    ) {
      // Defaults inside a destructured parameter: `function PairAHost({ label = "Pair a host" })`.
      const params = node["params"];
      if (Array.isArray(params)) {
        for (const param of params) {
          if (!isAstNode(param)) continue;
          walk(param, (inner) => {
            if (inner.type !== "AssignmentPattern") return;
            const right = inner["right"];
            if (!isAstNode(right)) return;
            addRenderedExpression(right, "default-param", "param.default", new Set(), (text) =>
              looksLikeUiText(text, path),
            );
          });
        }
      }
    }

    if (node.type === "AssignmentExpression") {
      // `heading.textContent = "Update your browser"` is DOM text even though it is not JSX.
      const left = node["left"];
      if (isAstNode(left) && left.type === "MemberExpression") {
        const property = left["property"];
        const name = isAstNode(property) ? (identifierName(property) ?? literalText(property)) : undefined;
        if (name === "textContent" || name === "innerText") {
          const right = node["right"];
          if (isAstNode(right)) {
            addRenderedExpression(right, "dom-text", `dom.${name}`, new Set(), (text) => looksLikeUiText(text, path));
          }
        }
      }
      return;
    }

    if (node.type === "AssignmentPattern" && parent !== undefined && parentKey === "params") {
      // A component's default copy: `label = "Pair a host"` renders as the Button's child.
      const right = node["right"];
      if (isAstNode(right)) {
        addRenderedExpression(right, "default-param", "param.default", new Set(), (text) =>
          looksLikeUiText(text, path),
        );
      }
      return;
    }

    if (node.type === "Property") {
      const key = propertyName(node);
      const value = node["value"];
      if (!isAstNode(value)) return;
      if (
        key !== undefined &&
        COPY_FUNCTION_KEYS.has(key) &&
        (value.type === "ArrowFunctionExpression" || value.type === "FunctionExpression")
      ) {
        addFunctionCopy(value, key);
        return;
      }
      const renderedKey = key !== undefined && (OBJECT_LABEL_KEYS.has(key) || RENDERED_PROP_KEYS.has(key));
      if (value.type !== "Literal") {
        if (key !== undefined && !path.endsWith("apps/web/src/keys/actions.ts")) {
          addRenderedExpression(
            value,
            "object-copy",
            renderedKey ? `object.prop[${key}]` : `object.${key}`,
            new Set(),
            (text) => (renderedKey ? looksLikeUiText(text, path) : looksLikeUiCopy(text, path)),
          );
        }
        return;
      }
      const text = literalText(value);
      if (text === undefined) return;
      if (key === "body" && PUSH_BODY_FILES.test(path)) {
        addCandidate(value, text, "notification-body", "object.body");
      } else if (
        key !== undefined &&
        (OBJECT_LABEL_KEYS.has(key) ||
          (key === "group" && path.endsWith("apps/web/src/settings/settings-sections.tsx")))
      ) {
        const notificationAction = key === "title" && path.endsWith("apps/web/src/push/notice-display.ts");
        const kind = notificationAction
          ? "notification-action"
          : key === "label"
            ? "object-label"
            : key === "group"
              ? "object-group"
              : `object-${key}`;
        // A rendered prop such as `label` or `title` is copy by name, including a one-character key name such as F1.
        addCandidate(value, text, kind, `object.${key}`);
      } else if (!path.endsWith("apps/web/src/keys/actions.ts") && looksLikeUiCopy(text, path)) {
        // actions.ts has dedicated SEND_LABEL/SCOPE_LABEL extraction below, so its keys keep their own kinds.
        addCandidate(value, text, "object-copy", `object.${key ?? "value"}`);
      }
      return;
    }

    if (node.type === "ReturnStatement") {
      const argument = node["argument"];
      if (isAstNode(argument)) {
        // A capitalized rendered return is copy. Lowercase sentences return through the sentence-like fallback below.
        addRenderedExpression(argument, "return-copy", "return.value", new Set(), (text) =>
          looksLikeUiCopy(text, path),
        );
      }
      return;
    }

    if (node.type === "VariableDeclarator") {
      // Specialized label extraction below owns these files, so their [id, label] kinds are not preempted.
      if (MENU_SOURCE.test(path) || path.endsWith(FIRST_RUN_GUIDE) || path.endsWith("apps/web/src/keys/actions.ts"))
        return;
      const init = node["init"];
      if (isAstNode(init)) {
        addRenderedExpression(init, "const-copy", "const.value", new Set(), (text) => looksLikeUiCopy(text, path));
      }
      return;
    }

    if (node.type === "ArrayExpression") {
      // The Electron menus and the first-run guide have their own [id, label] extraction below.
      if (MENU_SOURCE.test(path) || path.endsWith(FIRST_RUN_GUIDE)) return;
      const elements = node["elements"];
      if (!Array.isArray(elements)) return;
      for (const element of elements) {
        if (!isAstNode(element) || element.type !== "Literal") continue;
        const text = literalText(element);
        if (text !== undefined && looksLikeUiCopy(text, path)) {
          addCandidate(element, text, "array-copy", "array.item");
        }
      }
      return;
    }

    if (node.type === "CallExpression") {
      const name = calleeName(node);
      const args = node["arguments"];
      if (name === undefined || !Array.isArray(args)) return;
      if ((name === "app" || name === "term") && path.endsWith("apps/web/src/keys/actions.ts")) {
        const label = args[1];
        if (isAstNode(label) && label.type === "Literal") {
          const text = literalText(label);
          if (text !== undefined) addCandidate(label, text, "action-label", `actions.${name}`);
        } else if (isAstNode(label) && label.type === "TemplateLiteral") {
          addCandidate(label, source.slice(label.start, label.end), "action-label-template", `actions.${name}`);
        }
      }
      if (name === "row" && path.endsWith("apps/web/src/settings/setting-rows.ts")) {
        const title = args[1];
        const detail = args[2];
        const words = args[3];
        if (isAstNode(title) && title.type === "Literal") {
          const text = literalText(title);
          if (text !== undefined) addCandidate(title, text, "settings-row-title", "settings.row.title");
        }
        if (isAstNode(detail) && detail.type === "Literal") {
          const text = literalText(detail);
          if (text !== undefined) addCandidate(detail, text, "settings-row-detail", "settings.row.detail");
        }
        if (isAstNode(words) && words.type === "ArrayExpression") {
          const elements = words["elements"];
          if (Array.isArray(elements)) {
            for (const element of elements) {
              if (!isAstNode(element) || element.type !== "Literal") continue;
              const text = literalText(element);
              if (text !== undefined) addCandidate(element, text, "settings-word", "settings.row.words");
            }
          }
        }
      }
      if (name === "key" && path.endsWith("apps/web/src/keybar/catalog.ts")) {
        for (const index of [1, 2]) {
          const label = args[index];
          if (!isAstNode(label) || label.type !== "Literal") continue;
          const text = literalText(label);
          if (text === undefined) continue;
          addCandidate(
            label,
            text,
            index === 1 ? "special-key-label" : "special-key-name",
            index === 1 ? "keybar.label" : "keybar.name",
          );
        }
      }
      if (name === "showNotification" && path.endsWith("apps/web/src/sw.ts")) {
        const title = args[0];
        if (isAstNode(title) && title.type === "Literal") {
          const text = literalText(title);
          if (text !== undefined) addCandidate(title, text, "notification-title", "sw.showNotification.title");
        }
        const options = args[1];
        if (isAstNode(options)) {
          const body = objectProperty(options, "body");
          if (body !== undefined && body.type === "Literal") {
            const text = literalText(body);
            if (text !== undefined) addCandidate(body, text, "notification-body", "sw.showNotification.body");
          }
        }
      }
      if (UI_CALL_NAMES.has(name)) {
        // `setError("...")`, `told("...")`, `row(id, title, description)` and their peers hand a person copy.
        const first = UI_CALL_SKIP_FIRST_ARG.has(name) ? 1 : 0;
        for (let index = first; index < args.length; index += 1) {
          const argument = args[index];
          if (!isAstNode(argument)) continue;
          addRenderedExpression(argument, "ui-call", `call.${name}`, new Set(), (text) =>
            looksLikeCallCopy(text, path),
          );
        }
      }
      return;
    }
  });

  // The settings search words live in a record of arrays, not in `words` properties.
  if (path.endsWith("apps/web/src/settings/settings-search.ts")) {
    const sectionWords = variableInitializer(program, "SECTION_WORDS");
    if (sectionWords !== undefined) {
      walk(sectionWords, (node) => {
        if (node.type !== "Literal") return;
        const text = literalText(node);
        if (text !== undefined) addCandidate(node, text, "settings-section-word", "settings.section.words");
      });
    }
  }

  // SEND_LABEL is a record of display names keyed by the control byte a send: action carries.
  if (path.endsWith("apps/web/src/keys/actions.ts")) {
    const sendLabel = variableInitializer(program, "SEND_LABEL");
    if (sendLabel !== undefined) {
      walk(sendLabel, (node) => {
        if (node.type !== "Property") return;
        const value = node["value"];
        if (!isAstNode(value) || value.type !== "Literal") return;
        const text = literalText(value);
        if (text !== undefined) addCandidate(value, text, "send-label", "actions.send");
      });
    }
  }

  // ACTIONS' scope headings are a record of two labels rather than `label` properties.
  if (path.endsWith("apps/web/src/keys/actions.ts")) {
    const scopeLabel = variableInitializer(program, "SCOPE_LABEL");
    if (scopeLabel !== undefined) {
      walk(scopeLabel, (node) => {
        if (node.type !== "Property") return;
        const value = node["value"];
        if (!isAstNode(value) || value.type !== "Literal") return;
        const text = literalText(value);
        if (text !== undefined) addCandidate(value, text, "scope-label", "actions.scope");
      });
    }
  }

  // The Shell menu stores its labels as [action, label] and [group, items] tuples.
  if (path.endsWith("apps/desktop/src/main/shell-menu.ts")) {
    const items = variableInitializer(program, "ITEMS");
    const visitItems = (node: AstNode): void => {
      if (node.type !== "ArrayExpression") return;
      const elements = node["elements"];
      if (!Array.isArray(elements)) return;
      const first = elements[0];
      const second = elements[1];
      if (isAstNode(first) && first.type === "Literal" && isAstNode(second) && second.type === "Literal") {
        const label = literalText(second);
        if (label !== undefined) addCandidate(second, label, "shell-menu-label", "shell-menu.item");
        return;
      }
      if (isAstNode(first) && first.type === "Literal" && isAstNode(second) && second.type === "ArrayExpression") {
        const label = literalText(first);
        if (label !== undefined) addCandidate(first, label, "shell-menu-group", "shell-menu.group");
        visitItems(second);
        return;
      }
      if (isAstNode(first) && first.type === "Literal" && isAstNode(second)) {
        const label = literalText(first);
        if (label !== undefined) addCandidate(first, label, "shell-menu-group", "shell-menu.group");
        return;
      }
      for (const element of elements) if (isAstNode(element)) visitItems(element);
    };
    if (items !== undefined) visitItems(items);
    const keys = variableInitializer(program, "KEYS");
    if (keys !== undefined) {
      walk(keys, (node) => {
        if (node.type !== "Property") return;
        const value = node["value"];
        if (!isAstNode(value) || value.type !== "Literal") return;
        const text = literalText(value);
        if (text !== undefined) addCandidate(value, text, "menu-key-label", "shell-menu.key");
      });
    }
  }

  // The main Electron menu stores the Command Palette entry as [action, label] and the text-size items as
  // textItem(id, label, accelerator, action) call arguments; both render the label and keep the rest as code.
  if (path.endsWith("apps/desktop/src/main/menu.ts")) {
    walk(program, (node) => {
      if (node.type === "CallExpression" && calleeName(node) === "textItem") {
        const args = node["arguments"];
        const label = Array.isArray(args) ? args[1] : undefined;
        if (!isAstNode(label) || label.type !== "Literal") return;
        const text = literalText(label);
        if (text !== undefined) addCandidate(label, text, "menu-label", "menu.textItem.label");
        return;
      }
      if (node.type !== "ArrayExpression") return;
      const elements = node["elements"];
      if (!Array.isArray(elements) || elements.length !== 2) return;
      const first = elements[0];
      const second = elements[1];
      if (!isAstNode(first) || !isAstNode(second) || second.type !== "Literal") return;
      const id = first.type === "Literal" ? literalText(first) : identifierName(first);
      const label = literalText(second);
      if (id !== undefined && label !== undefined && (ACTION_ID.test(id) || first.type === "Identifier")) {
        addCandidate(second, label, "menu-label", "menu.item");
      }
    });
  }

  // The first-run guide's steps are [id, label] pairs; the label is drawn and the id is code.
  if (path.endsWith(FIRST_RUN_GUIDE)) {
    walk(program, (node) => {
      if (node.type !== "ArrayExpression") return;
      const elements = node["elements"];
      if (!Array.isArray(elements) || elements.length !== 2) return;
      const id = elements[0];
      const label = elements[1];
      if (!isAstNode(id) || id.type !== "Literal" || !isAstNode(label) || label.type !== "Literal") return;
      const idText = literalText(id);
      const labelText = literalText(label);
      if (idText === undefined || labelText === undefined) return;
      if (!idText.includes(" ") && labelText.includes(" ") && HUMAN_LETTER.test(labelText)) {
        addCandidate(label, labelText, "guide-step-label", "guide.steps.label");
      }
    });
  }

  // Second pass: every remaining string literal is an explicit exclusion with a reason.
  walk(program, (node, parent) => {
    if (node.type === "Literal") {
      const text = literalText(node);
      if (text === undefined) return;
      if (candidates.has(spanKeyOf(node.start, node.end))) return;
      const reason = isConsoleCall(parent)
        ? "log"
        : parent?.type === "JSXAttribute"
          ? "attribute-not-user-facing"
          : (menuLiteralExclusion(node, parent, path) ??
            guideLiteralExclusion(node, parent, path) ??
            classifyNonCandidate(text, path, parent, node));
      if ((reason === "not-in-ui-context" || reason === "error-message") && looksLikeSentenceLike(text, path)) {
        // A sentence that no code pattern explains is copy wherever it sits, including error messages the UI shows.
        addCandidate(node, text, "sentence-like", "sentence-like");
        return;
      }
      addExclusion(node, text, reason, `literal.${reason}`);
      return;
    }
    if (node.type === "TemplateLiteral") {
      if (candidates.has(spanKeyOf(node.start, node.end))) return;
      const raw = source.slice(node.start, node.end);
      const probe = templateProbe(raw);
      const reason = looksLikeCacheKey(raw, probe)
        ? "cache-key"
        : /\$\{[^}]*\}\s*(?:px|rem|em)\b/u.test(raw)
          ? "css-value"
          : (nonUiReasonOf(probe, path) ?? "dynamic");
      addExclusion(node, raw, reason, `template.${reason}`);
      return;
    }
    if (node.type === "JSXText") {
      if (candidates.has(spanKeyOf(node.start, node.end))) return;
      const text = literalText(node);
      if (text === undefined) return;
      addExclusion(node, text, "jsx-punctuation", "jsx.text");
    }
  });

  return {
    candidates: [...candidates.values()].toSorted(
      (left, right) =>
        compareText(left.path, right.path) || left.start - right.start || compareText(left.kind, right.kind),
    ),
    exclusions: [...exclusions.values()].toSorted(
      (left, right) =>
        compareText(left.path, right.path) || left.start - right.start || compareText(left.reason, right.reason),
    ),
    comments: parsed.comments.length,
  };
}

interface NativeLiteral {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly line: number;
}

function nativeLiterals(source: string): { literals: NativeLiteral[]; comments: number } {
  const literals: NativeLiteral[] = [];
  let comments = 0;
  let offset = 0;
  const lines = source.split("\n");
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trimStart();
    if (trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*") || trimmed.startsWith("*/")) {
      comments += 1;
      offset += line.length + 1;
      continue;
    }
    let cursor = 0;
    while (cursor < line.length) {
      const quote = line.indexOf('"', cursor);
      if (quote < 0) break;
      let end = quote + 1;
      let escaped = false;
      while (end < line.length) {
        const char = line[end] ?? "";
        if (escaped) {
          escaped = false;
        } else if (char === "\\") {
          escaped = true;
        } else if (char === '"') {
          break;
        }
        end += 1;
      }
      if (end >= line.length) break;
      const raw = line.slice(quote, end + 1);
      const start = offset + quote;
      const absoluteEnd = offset + end + 1;
      const text = raw
        .slice(1, -1)
        .replaceAll('\\"', '"')
        .replaceAll("\\\\", "\\")
        .replaceAll("\\n", "\n")
        .replaceAll("\\t", "\t");
      literals.push({ text, start, end: absoluteEnd, line: index + 1 });
      cursor = end + 1;
    }
    offset += line.length + 1;
  }
  return { literals, comments };
}

function nativeCandidate(literal: NativeLiteral, line: string, path: string): boolean {
  const text = literal.text.trim();
  if (text === "" || !HUMAN_LETTER.test(text)) return false;
  if (TERMINAL_ESCAPE.test(text) || looksLikeUrl(text) || looksLikePath(text, path) || looksLikeRegex(text))
    return false;
  if (PROTOCOL_CONSTANT.test(text) || /Content-Encoding|WebPush:|hmac\(|Data\(/u.test(line)) return false;
  if (/Log\.|NSLog\(|print\(|console\./u.test(line)) return false;
  if (text.includes(" ")) {
    const words = text.split(/\s+/u).filter(Boolean);
    return words.length >= 2 && HUMAN_LETTER.test(text);
  }
  return (
    /\b(?:addAction|setContentTitle|setContentText|setDescription|NotificationChannel|title|message|label|reject)\b/u.test(
      line,
    ) && /^[A-Z][\p{L}'-]+$/u.test(text)
  );
}

function extractNative(source: string, path: string, surface: SurfaceId): ExtractResult {
  const { literals, comments } = nativeLiterals(source);
  const starts = lineStartsOf(source);
  const candidates: UiStringCandidate[] = [];
  const exclusions: UiStringExclusion[] = [];
  const lines = source.split("\n");
  for (const literal of literals) {
    const line = lines[literal.line - 1] ?? "";
    const { line: lineNumber, column } = positionAt(starts, literal.start);
    if (nativeCandidate(literal, line, path)) {
      const fileName = path.split("/").at(-1) ?? path;
      const kind = /Notice/u.test(fileName) ? "native-notice" : "native-ui-text";
      candidates.push({
        path,
        surface,
        line: lineNumber,
        column,
        start: literal.start,
        end: literal.end,
        text: collapse(literal.text),
        kind,
        context: "native.literal",
      });
    } else {
      const reason = looksLikeRegex(literal.text)
        ? "regex"
        : /Log\.|NSLog\(|print\(|console\./u.test(line)
          ? "log"
          : classifyNonCandidate(literal.text, path, undefined);
      exclusions.push({
        path,
        surface,
        line: lineNumber,
        column,
        start: literal.start,
        end: literal.end,
        text: collapse(literal.text).slice(0, 160),
        reason,
        rule: `native.${reason}`,
      });
    }
  }
  return { candidates, exclusions, comments };
}

const XML_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  quot: '"',
};

function decodeXmlText(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/gu, (entity: string, body: string) => {
    if (body.startsWith("#x")) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isInteger(code) ? String.fromCodePoint(code) : entity;
    }
    if (body.startsWith("#")) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isInteger(code) ? String.fromCodePoint(code) : entity;
    }
    return XML_ENTITIES[body] ?? entity;
  });
}

/** Android's <string name="...">text</string> resources; ids and keys are excluded with their own reason. */
function extractAndroidStrings(source: string, path: string, surface: SurfaceId): ExtractResult {
  const starts = lineStartsOf(source);
  const candidates: UiStringCandidate[] = [];
  const exclusions: UiStringExclusion[] = [];
  for (const match of source.matchAll(/<string\b([^>]*)>([\s\S]*?)<\/string>/gu)) {
    const attributes = match[1] ?? "";
    const raw = match[2] ?? "";
    const name = /\bname\s*=\s*"([^"]*)"/u.exec(attributes)?.[1] ?? "";
    const innerStart = (match.index ?? 0) + match[0].indexOf(">") + 1;
    let content = raw.trim();
    let contentStart = innerStart + raw.length - raw.trimStart().length;
    if (content.startsWith("<![CDATA[") && content.endsWith("]]>")) {
      contentStart += 9;
      content = content.slice(9, -3);
    }
    const text = collapse(decodeXmlText(content));
    const start = contentStart;
    const end = contentStart + content.length;
    const { line, column } = positionAt(starts, start);
    const nonUiReason = ANDROID_NON_UI_RESOURCE.has(name)
      ? "android-resource-id"
      : text === "" ||
          !HUMAN_LETTER.test(text) ||
          looksLikeUrl(text) ||
          looksLikePath(text, path) ||
          looksLikeRegex(text) ||
          looksLikeEnumOrId(text)
        ? classifyNonCandidate(text, path, undefined)
        : undefined;
    if (nonUiReason !== undefined) {
      exclusions.push({
        path,
        surface,
        line,
        column,
        start,
        end,
        text: text.slice(0, 160),
        reason: nonUiReason,
        rule: "android.string",
      });
    } else {
      candidates.push({
        path,
        surface,
        line,
        column,
        start,
        end,
        text,
        kind: "android-string",
        context: `android.string[${name}]`,
      });
    }
  }
  const comments = (source.match(/<!--[\s\S]*?-->/gu) ?? []).length;
  return {
    candidates: candidates.toSorted((left, right) => left.start - right.start),
    exclusions: exclusions.toSorted((left, right) => left.start - right.start),
    comments,
  };
}

function extractHtmlUi(source: string, path: string, surface: SurfaceId): ExtractResult {
  const candidates: UiStringCandidate[] = [];
  const exclusions: UiStringExclusion[] = [];
  const starts = lineStartsOf(source);
  const titleMatch = /<title>([^<]+)<\/title>/u.exec(source);
  if (titleMatch?.[1] !== undefined) {
    const start = titleMatch.index + "<title>".length;
    const text = collapse(titleMatch[1]);
    const pos = positionAt(starts, start);
    candidates.push({
      path,
      surface,
      line: pos.line,
      column: pos.column,
      start,
      end: start + titleMatch[1].length,
      text,
      kind: "html-title",
      context: "html.title",
    });
  }
  const metaPattern =
    /<meta\b[^>]*\b(?:name|property)=["'](description|apple-mobile-web-app-title|og:site_name|og:title|og:description|og:image:alt|twitter:title|twitter:description|twitter:image:alt)["'][^>]*\bcontent=["']([^"']+)["']/gu;
  for (const match of source.matchAll(metaPattern)) {
    const key = match[1];
    const value = match[2];
    if (key === undefined || value === undefined) continue;
    const start = match.index;
    const pos = positionAt(starts, start);
    candidates.push({
      path,
      surface,
      line: pos.line,
      column: pos.column,
      start,
      end: start + match[0].length,
      text: collapse(value),
      kind: "html-meta",
      context: `html.meta[${key}]`,
    });
  }
  return { candidates, exclusions, comments: 0 };
}

/** Extract the UI strings and exclusions from one TS/TSX, HTML, Android string resource or native mobile source. */
export function extractSource(source: string, path: string, surface: SurfaceId): ExtractResult {
  if (path.endsWith(".html")) return extractHtmlUi(source, path, surface);
  if (ANDROID_STRINGS.test(path)) return extractAndroidStrings(source, path, surface);
  return NATIVE_EXTENSION.test(path) ? extractNative(source, path, surface) : extractTs(source, path, surface);
}

function surfaceOf(relativePath: string): SurfaceId {
  if (relativePath === "apps/web/src/sw.ts" || relativePath === "apps/web/src/push/notice-display.ts") {
    return "web-service-worker";
  }
  if (
    relativePath === "apps/web/src/settings/setting-rows.ts" ||
    relativePath === "apps/web/src/settings/settings-search.ts"
  ) {
    return "web-settings";
  }
  if (relativePath === "apps/desktop/src/main/menu.ts" || relativePath === "apps/desktop/src/main/shell-menu.ts") {
    return "desktop-menus";
  }
  if (relativePath.startsWith("apps/web/src/")) return "web";
  if (relativePath.startsWith("packages/ui/src/")) return "ui";
  if (relativePath.startsWith("apps/desktop/src/")) return "desktop";
  return "mobile";
}

function fileExclusion(relativePath: string): string | undefined {
  if (EXTRA_SURFACE_FILES.some((extra) => extra.path === relativePath)) return undefined;
  if (TEST_FILE.test(relativePath) || TEST_PATH.test(relativePath)) return "tests-fixtures";
  if (GENERATED_PATH.test(relativePath) || relativePath.endsWith(".d.ts")) return "generated-types";
  if (ANDROID_STRINGS.test(relativePath)) return undefined;
  const surface = surfaceOf(relativePath);
  const extension = SOURCE_EXTENSIONS[surface].find((candidate) => relativePath.endsWith(candidate));
  if (extension === undefined) return surface === "mobile" ? "non-native-source" : "non-source-extension";
  return undefined;
}

function toPosix(path: string): string {
  return path.split(sep).join("/");
}

function enumerateFiles(root: string, directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const absolute = join(directory, entry.name);
    if (entry.isDirectory()) {
      found.push(...enumerateFiles(root, absolute));
    } else if (entry.isFile()) {
      found.push(toPosix(relative(root, absolute)));
    }
  }
  return found;
}

function countBy<T extends string>(values: readonly T[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
  return Object.fromEntries(Object.entries(counts).toSorted(([left], [right]) => compareText(left, right)));
}

/**
 * The complete inventory of a checkout. It reads only files under the four surface roots and never writes; the
 * returned object is stable across runs.
 */
export function collectInventory(rootDirectory: string): UiStringInventory {
  const root = resolve(rootDirectory);
  const files: InventoryFile[] = [];
  const candidates: UiStringCandidate[] = [];
  const exclusions: UiStringExclusion[] = [];
  let comments = 0;

  for (const extra of EXTRA_SURFACE_FILES) {
    const abs = join(root, extra.path);
    if (!existsSync(abs)) throw new InventoryParseError(extra.path, 1, `missing required surface file: ${extra.path}`);
    const source = readFileSync(abs, "utf8");
    const extracted = extractSource(source, extra.path, extra.surface);
    candidates.push(...extracted.candidates);
    exclusions.push(...extracted.exclusions);
    comments += extracted.comments;
    files.push({
      path: extra.path,
      surface: extra.surface,
      status: "scanned",
      candidates: extracted.candidates.length,
      exclusions: extracted.exclusions.length,
      comments: extracted.comments,
    });
  }

  for (const surface of ROOT_SURFACES) {
    const directory = join(root, surface.root);
    if (!statSync(directory).isDirectory()) throw new Error(`inventory surface is not a directory: ${surface.root}`);
    for (const relativePath of enumerateFiles(root, directory).toSorted(compareText)) {
      const id = surfaceOf(relativePath);
      const reason = fileExclusion(relativePath);
      if (reason !== undefined) {
        files.push({
          path: relativePath,
          surface: id,
          status: "excluded",
          reason,
          candidates: 0,
          exclusions: 0,
          comments: 0,
        });
        continue;
      }
      const source = readFileSync(join(root, relativePath), "utf8");
      const extracted = extractSource(source, relativePath, id);
      candidates.push(...extracted.candidates);
      exclusions.push(...extracted.exclusions);
      comments += extracted.comments;
      files.push({
        path: relativePath,
        surface: id,
        status: "scanned",
        candidates: extracted.candidates.length,
        exclusions: extracted.exclusions.length,
        comments: extracted.comments,
      });
    }
  }

  const sortedCandidates = candidates.toSorted(
    (left, right) =>
      compareText(left.path, right.path) || left.start - right.start || compareText(left.kind, right.kind),
  );
  const sortedExclusions = exclusions.toSorted(
    (left, right) =>
      compareText(left.path, right.path) || left.start - right.start || compareText(left.reason, right.reason),
  );
  const sortedFiles = files.toSorted((left, right) => compareText(left.path, right.path));

  const surfaceIds = Object.keys(SURFACE_ROOTS) as SurfaceId[];
  validateExclusionsManifest(join(root, "qa/i18n-exclusions.json"), surfaceIds);
  const surfaceItems = extractAllSurfaceItems(root);
  const unclassified_excluded =
    sortedFiles.filter((file) => file.status === "excluded" && (file.reason === undefined || file.reason === ""))
      .length + sortedExclusions.filter((exclusion) => exclusion.reason === "").length;

  const surfaces = surfaceIds.map((id): InventorySurface => {
    const owned = sortedFiles.filter((file) => file.surface === id);
    const roots = SURFACE_ROOTS[id];
    return {
      id,
      roots,
      files: owned.map((file) => file.path),
      excludedFiles: owned.flatMap((file) =>
        file.status === "excluded" && file.reason !== undefined ? [{ path: file.path, reason: file.reason }] : [],
      ),
      scanned: owned.filter((file) => file.status === "scanned").length,
      excluded: owned.filter((file) => file.status === "excluded").length,
      candidates: owned.reduce((sum, file) => sum + file.candidates, 0),
      exclusions: owned.reduce((sum, file) => sum + file.exclusions, 0),
    };
  });

  const requestedSurfaces = REQUESTED_SURFACES.map((requested): RequestedSurface => {
    const owned = surfaces.filter((surface) => requested.surfaces.includes(surface.id));
    return {
      name: requested.name,
      surfaces: requested.surfaces,
      roots: [...new Set(owned.flatMap((surface) => surface.roots))].toSorted(compareText),
      files: owned.reduce((sum, surface) => sum + surface.files.length, 0),
      scanned: owned.reduce((sum, surface) => sum + surface.scanned, 0),
      excluded: owned.reduce((sum, surface) => sum + surface.excluded, 0),
      candidates: owned.reduce((sum, surface) => sum + surface.candidates, 0),
    };
  });

  const byReason = countBy(sortedExclusions.map((exclusion) => exclusion.reason));
  if (comments > 0) byReason["comment"] = (byReason["comment"] ?? 0) + comments;

  return {
    version: 1,
    generatedBy: "qa/i18n-inventory.ts",
    fileRules: FILE_RULES,
    surfaces,
    requestedSurfaces,
    files: sortedFiles,
    candidates: sortedCandidates,
    exclusions: sortedExclusions,
    unclassified_excluded,
    surfaceItems,
    totals: {
      files: sortedFiles.length,
      scanned: sortedFiles.filter((file) => file.status === "scanned").length,
      excludedFiles: sortedFiles.filter((file) => file.status === "excluded").length,
      candidates: sortedCandidates.length,
      exclusions: sortedExclusions.length,
      comments,
      byKind: countBy(sortedCandidates.map((candidate) => candidate.kind)),
      byReason,
    },
  };
}

function main(): void {
  const args = Bun.argv.slice(2);
  const outIndex = args.indexOf("--out");
  const out = outIndex < 0 ? undefined : args[outIndex + 1];
  if (out === undefined || out === "") {
    console.error("usage: bun qa/i18n-inventory.ts --out <path/to/i18n-inventory.json>");
    process.exit(2);
  }
  const inventory = collectInventory(resolve(import.meta.dir, ".."));
  writeFileSync(resolve(out), `${JSON.stringify(inventory, null, 2)}\n`);
  console.log(
    `i18n-inventory: ${String(inventory.totals.files)} files, ${String(inventory.totals.scanned)} scanned, ` +
      `${String(inventory.totals.candidates)} candidates, ${String(inventory.totals.exclusions)} exclusions, ` +
      `${String(inventory.totals.comments)} comments -> ${resolve(out)}`,
  );
}

if (import.meta.main) main();
