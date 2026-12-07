#!/usr/bin/env bun
/**
 * The UI string inventory behind the Korean localization (plan Todo 2 / GAP-1/GAP-3): every string a person can read
 * in `apps/web/src`, `packages/ui/src`, `apps/desktop/src`, the service worker, the settings search rows, the Electron
 * menus and the native mobile sources, each with the file, line and JSX/object context it came from, plus an explicit
 * reason for every literal that is deliberately not UI text.
 *
 * TypeScript and TSX are parsed with the same `oxc-parser` the repository already installs, so JSX text and
 * user-visible attributes are found structurally rather than by a regex over source. The native mobile files have no
 * parser in this workspace, so they use a conservative literal scanner: a string becomes a candidate only when it is a
 * sentence or a single label in a notification/text context, and everything else is recorded with a reason.
 *
 *   bun qa/i18n-inventory.ts --out C:/path/to/i18n-inventory.json
 *
 * The output is deterministic: files, candidates and exclusions are sorted by path and offset, it carries only
 * repository-relative paths, and re-extraction over the same tree yields byte-identical JSON.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { parseSync } from "oxc-parser";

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
  web: ["apps/web/src"],
  "web-service-worker": ["apps/web/src/sw.ts"],
  "web-settings": ["apps/web/src/settings/setting-rows.ts", "apps/web/src/settings/settings-search.ts"],
  ui: ["packages/ui/src"],
  desktop: ["apps/desktop/src"],
  "desktop-menus": ["apps/desktop/src/main/menu.ts", "apps/desktop/src/main/shell-menu.ts"],
  mobile: ["apps/mobile"],
};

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

const OBJECT_LABEL_KEYS = new Set([
  "alt",
  "ariaDescription",
  "ariaLabel",
  "ariaPlaceholder",
  "ariaValuetext",
  "description",
  "detail",
  "label",
  "placeholder",
  "title",
]);

const PUSH_BODY_FILES = /apps\/(?:web\/src\/(?:push\/|sw\.ts)|desktop\/src\/main\/notice\.ts|mobile\/)/;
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
    if (!isAstNode(statement) || statement.type !== "VariableDeclaration") continue;
    const declarations = statement["declarations"];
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
  return URL_TEXT.test(text) || text.startsWith("//") || text.includes("://");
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

function looksLikeCss(text: string): boolean {
  const value = text.trim();
  if (value.startsWith("--") || value.startsWith("tw-") || value.startsWith("bg-") || value.startsWith("text-")) {
    return true;
  }
  if (CSS_DECLARATION.test(value)) return true;
  return CSS_CLASS.test(value) && value.includes("-") && !value.includes(" ");
}

function looksLikeLogKey(text: string): boolean {
  return LOG_KEY.test(text.trim()) && !HUMAN_LETTER.test(text.replace(/\.[a-z0-9_]+$/u, ""));
}

function classifyNonCandidate(text: string, path: string, parent: AstNode | undefined): string {
  const value = text.trim();
  if (value === "") return "blank";
  if (TERMINAL_ESCAPE.test(text)) return "terminal-bytes";
  if (looksLikeUrl(value)) return "url";
  if (looksLikePath(value, path)) return "file-path";
  if (looksLikeRegex(value)) return "regex";
  if (parent !== undefined) {
    if (
      parent.type === "ImportDeclaration" ||
      parent.type === "ExportAllDeclaration" ||
      parent.type === "ExportNamedDeclaration"
    )
      return "module-specifier";
    if (parent.type === "CallExpression" || parent.type === "NewExpression") {
      const name = calleeName(parent);
      if (name === "log" || name === "warn" || name === "error" || name === "info" || name === "debug") {
        return "log-key";
      }
      if (name === "Error" || name === "reject") return "error-message";
    }
  }
  if (PROTOCOL_CONSTANT.test(value)) return "protocol-constant";
  if (looksLikeCss(value)) return "css-class";
  if (looksLikeLogKey(value)) return "log-key";
  if (looksLikeEnumOrId(value)) return "enum-or-id";
  if (!HUMAN_LETTER.test(value)) return "punctuation-or-number";
  return "not-in-ui-context";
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

  const addCandidate = (node: AstNode, text: string, kind: string, context: string): void => {
    const normalized = collapse(text);
    if (normalized === "" || !HUMAN_LETTER.test(normalized)) return;
    const key = spanKeyOf(node.start, node.end);
    if (candidates.has(key)) return;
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

  // First pass: structural candidates from JSX, label maps, settings rows and the app-specific label arrays.
  walk(program, (node, parent) => {
    if (node.type === "JSXText" && parent !== undefined && parent.type === "JSXElement") {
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
      const value = node["value"];
      if (USER_VISIBLE_ATTRIBUTES.has(name)) {
        if (isAstNode(value) && value.type === "Literal") {
          const text = literalText(value);
          if (text !== undefined) addCandidate(value, text, "jsx-attribute", `jsx.attribute[${name}]`);
        } else if (isAstNode(value) && value.type === "JSXExpressionContainer") {
          const expression = value["expression"];
          if (isAstNode(expression) && expression.type === "Literal") {
            const text = literalText(expression);
            if (text !== undefined) addCandidate(expression, text, "jsx-attribute", `jsx.attribute[${name}]`);
          } else {
            addExclusion(value, "<dynamic>", "dynamic", `jsx.attribute[${name}]`);
          }
        }
      }
      return;
    }

    if (node.type === "JSXExpressionContainer") {
      const expression = node["expression"];
      if (isAstNode(expression) && expression.type === "Literal") {
        const text = literalText(expression);
        if (text !== undefined) addCandidate(expression, text, "jsx-expression-text", "jsx.expression");
      }
      return;
    }

    if (node.type === "Property") {
      const key = propertyName(node);
      const value = node["value"];
      if (key === undefined || !isAstNode(value) || value.type !== "Literal") return;
      const text = literalText(value);
      if (text === undefined) return;
      if (
        OBJECT_LABEL_KEYS.has(key) ||
        (key === "group" && path.endsWith("apps/web/src/settings/settings-sections.tsx"))
      ) {
        const notificationAction = key === "title" && path.endsWith("apps/web/src/push/notice-display.ts");
        const kind = notificationAction
          ? "notification-action"
          : key === "label"
            ? "object-label"
            : key === "group"
              ? "object-group"
              : `object-${key}`;
        addCandidate(value, text, kind, `object.${key}`);
      } else if (key === "body" && PUSH_BODY_FILES.test(path)) {
        addCandidate(value, text, "notification-body", "object.body");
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

  // The main Electron menu also stores the Command Palette entry as an [action, label] pair.
  if (path.endsWith("apps/desktop/src/main/menu.ts")) {
    walk(program, (node) => {
      if (node.type !== "ArrayExpression") return;
      const elements = node["elements"];
      if (!Array.isArray(elements) || elements.length !== 2) return;
      const first = elements[0];
      const second = elements[1];
      if (!isAstNode(first) || first.type !== "Literal") return;
      if (!isAstNode(second) || second.type !== "Literal") return;
      const id = literalText(first);
      const label = literalText(second);
      if (id !== undefined && label !== undefined && ACTION_ID.test(id)) {
        addCandidate(second, label, "menu-label", "menu.item");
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
          : classifyNonCandidate(text, path, parent);
      addExclusion(node, text, reason, `literal.${reason}`);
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

/** Extract the UI strings and exclusions from one TS/TSX or native mobile source. */
export function extractSource(source: string, path: string, surface: SurfaceId): ExtractResult {
  return NATIVE_EXTENSION.test(path) ? extractNative(source, path, surface) : extractTs(source, path, surface);
}

function surfaceOf(relativePath: string): SurfaceId {
  if (relativePath === "apps/web/src/sw.ts") return "web-service-worker";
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
  if (TEST_FILE.test(relativePath) || TEST_PATH.test(relativePath)) return "tests-fixtures";
  if (GENERATED_PATH.test(relativePath) || relativePath.endsWith(".d.ts")) return "generated-types";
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
