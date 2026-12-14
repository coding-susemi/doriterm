import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseSync } from "oxc-parser";
import type { SurfaceId } from "./i18n-inventory.ts";

export interface AstLike {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: unknown;
}

export class InventoryItemError extends Error {
  override readonly name = "InventoryItemError";
  readonly surface: string;
  readonly item: string;

  constructor(surface: string, item: string, message: string) {
    super(`[${surface}] ${item}: ${message}`);
    this.surface = surface;
    this.item = item;
  }
}

export interface ExclusionManifestEntry {
  readonly id: string;
  readonly kind: "file" | "literal";
  readonly reason: string;
}

export interface ExclusionManifest {
  readonly version: 1;
  readonly maxPerSurface: number;
  readonly surfaces: Readonly<Record<SurfaceId, readonly ExclusionManifestEntry[]>>;
}

export interface MenuSurfaceItem {
  readonly id: string;
  readonly label: string;
  readonly source: "shell-menu" | "menu";
}

export interface SettingHitItem {
  readonly id: string;
  readonly section: string;
  readonly title: string;
  readonly detail: string;
  readonly anchor?: string;
  readonly words: readonly string[];
}

export interface AnswerActionItem {
  readonly action: string;
  readonly title: string;
}

export interface NotificationCopyItem {
  readonly id: string;
  readonly producer: string;
  readonly text: string;
}

export interface SurfaceItemsSummary {
  readonly desktopMenus: readonly MenuSurfaceItem[];
  readonly shellMenuActionIds: readonly string[];
  readonly webSettings: readonly SettingHitItem[];
  readonly webServiceWorker: {
    readonly answerActions: readonly AnswerActionItem[];
    readonly notificationCopy: readonly NotificationCopyItem[];
  };
}

export const EXCLUSIONS_CAP_PER_SURFACE = 15;

const isNode = (value: unknown): value is AstLike =>
  typeof value === "object" && value !== null && !Array.isArray(value) && typeof (value as AstLike).type === "string";

const literalText = (node: AstLike | undefined): string | undefined =>
  node?.type === "Literal" && typeof node["value"] === "string" ? node["value"] : undefined;

const propKey = (node: AstLike): string | undefined => {
  const key = node["key"];
  if (!isNode(key)) return undefined;
  if (key.type === "Identifier" && typeof key["name"] === "string") return key["name"];
  return literalText(key);
};

const objProp = (node: AstLike, name: string): AstLike | undefined => {
  const props = node["properties"];
  if (!Array.isArray(props)) return undefined;
  for (const prop of props) {
    if (isNode(prop) && prop.type === "Property" && propKey(prop) === name) {
      return isNode(prop["value"]) ? prop["value"] : undefined;
    }
  }
  return undefined;
};

function parseProgram(source: string, path: string): AstLike {
  const parsed = parseSync(path, source, { sourceType: "module" });
  if (parsed.errors.length > 0) {
    throw new InventoryItemError("parser", path, parsed.errors[0]?.message ?? "parse error");
  }
  return parsed.program as unknown as AstLike;
}

function walkAst(node: AstLike, visitor: (cur: AstLike) => void): void {
  visitor(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === "type" || key === "start" || key === "end") continue;
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) walkAst(item, visitor);
    } else if (isNode(value)) {
      walkAst(value, visitor);
    }
  }
}

const unwrapExpr = (node: AstLike | undefined): AstLike | undefined => {
  let cur = node;
  while (
    cur !== undefined &&
    (cur.type === "TSAsExpression" || cur.type === "TSSatisfiesExpression" || cur.type === "ParenthesizedExpression")
  ) {
    const inner = cur["expression"];
    cur = isNode(inner) ? inner : undefined;
  }
  return cur;
};

function varInit(program: AstLike, name: string): AstLike | undefined {
  let found: AstLike | undefined;
  walkAst(program, (node) => {
    if (found !== undefined || node.type !== "VariableDeclarator") return;
    const id = node["id"];
    if (isNode(id) && id.type === "Identifier" && id["name"] === name && isNode(node["init"])) {
      found = unwrapExpr(node["init"]);
    }
  });
  return found;
}

/** Duplicate guard raised BEFORE any Set conversion so A,B -> A,B,B always fails with the offending id. */
export function assertNoDuplicateIds<T>(
  surface: string,
  items: readonly T[],
  idOf: (item: T) => string,
): readonly string[] {
  const seen: string[] = [];
  for (const item of items) {
    const id = idOf(item);
    if (seen.includes(id)) {
      throw new InventoryItemError(surface, id, `duplicate item id "${id}" detected before set conversion`);
    }
    seen.push(id);
  }
  return seen;
}

export function validateExclusionsManifest(
  manifestPath: string,
  expectedSurfaces: readonly SurfaceId[],
): ExclusionManifest {
  if (!existsSync(manifestPath)) {
    throw new InventoryItemError("exclusions", manifestPath, "missing qa/i18n-exclusions.json");
  }
  const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as Partial<ExclusionManifest>;
  if (raw.version !== 1 || typeof raw.surfaces !== "object" || raw.surfaces === null) {
    throw new InventoryItemError("exclusions", manifestPath, "invalid exclusions manifest schema");
  }
  for (const surface of expectedSurfaces) {
    const entries = raw.surfaces[surface];
    if (!Array.isArray(entries)) {
      throw new InventoryItemError(surface, "manifest", `missing exclusions list for surface "${surface}"`);
    }
    if (entries.length > EXCLUSIONS_CAP_PER_SURFACE) {
      throw new InventoryItemError(
        surface,
        `count=${entries.length}`,
        `exclusion cap exceeded (${entries.length} > ${EXCLUSIONS_CAP_PER_SURFACE})`,
      );
    }
    for (const entry of entries) {
      if (
        typeof entry?.id !== "string" ||
        entry.id.trim() === "" ||
        typeof entry?.reason !== "string" ||
        entry.reason.trim() === ""
      ) {
        throw new InventoryItemError(
          surface,
          String(entry?.id ?? "unknown"),
          "exclusion entry missing non-empty id or reason",
        );
      }
    }
  }
  return raw as ExclusionManifest;
}

export function extractDesktopMenuItems(root: string): {
  readonly items: readonly MenuSurfaceItem[];
  readonly shellActionIds: readonly string[];
} {
  const shellPath = join(root, "apps/desktop/src/main/shell-menu.ts");
  const menuPath = join(root, "apps/desktop/src/main/menu.ts");
  const shellProg = parseProgram(readFileSync(shellPath, "utf8"), "apps/desktop/src/main/shell-menu.ts");
  const menuProg = parseProgram(readFileSync(menuPath, "utf8"), "apps/desktop/src/main/menu.ts");

  const items: MenuSurfaceItem[] = [];
  const shellActionIds: string[] = [];

  const itemsInit = varInit(shellProg, "ITEMS");
  const visitShellArray = (arr: AstLike): void => {
    const elements = arr["elements"];
    if (!Array.isArray(elements)) return;
    for (const entry of elements) {
      if (!isNode(entry) || entry.type !== "ArrayExpression") continue;
      const pair = entry["elements"];
      if (!Array.isArray(pair) || pair.length !== 2) continue;
      const first = isNode(pair[0]) ? literalText(pair[0]) : undefined;
      const secondNode = isNode(pair[1]) ? pair[1] : undefined;
      const secondText = literalText(secondNode);
      if (first !== undefined && secondText !== undefined) {
        if (secondText.trim() === "") throw new InventoryItemError("desktop-menus", first, "blank shell menu label");
        items.push({ id: first, label: secondText, source: "shell-menu" });
        shellActionIds.push(first);
      } else if (first !== undefined && secondNode?.type === "ArrayExpression") {
        items.push({ id: `group:${first}`, label: first, source: "shell-menu" });
        visitShellArray(secondNode);
      } else if (first !== undefined && secondNode?.type === "CallExpression") {
        items.push({ id: `group:${first}`, label: first, source: "shell-menu" });
        if (first === "Select Space") {
          for (let i = 1; i <= 9; i += 1) {
            const id = `space.select:${i}`;
            items.push({ id, label: String(i), source: "shell-menu" });
            shellActionIds.push(id);
          }
        }
      }
    }
  };
  if (itemsInit?.type === "ArrayExpression") visitShellArray(itemsInit);
  items.push({ id: "menu:shell", label: "Shell", source: "shell-menu" });

  let seq = 0;
  walkAst(menuProg, (node) => {
    if (node.type === "CallExpression") {
      const callee = node["callee"];
      const name = isNode(callee) && callee.type === "Identifier" ? String(callee["name"]) : "";
      const args = node["arguments"];
      if (name === "textItem" && Array.isArray(args)) {
        const id = isNode(args[0]) ? literalText(args[0]) : undefined;
        const label = isNode(args[1]) ? literalText(args[1]) : undefined;
        if (id !== undefined) {
          if (label === undefined || label.trim() === "") {
            throw new InventoryItemError("desktop-menus", id, "missing or blank textItem menu label");
          }
          items.push({ id, label, source: "menu" });
        }
      }
    }
    if (node.type === "ArrayExpression") {
      const els = node["elements"];
      if (Array.isArray(els) && els.length === 2 && isNode(els[0]) && isNode(els[1])) {
        const firstId =
          els[0].type === "Identifier" && els[0]["name"] === "PALETTE" ? "app.palette" : literalText(els[0]);
        const label = literalText(els[1]);
        if (firstId === "app.palette") {
          if (label === undefined || label.trim() === "") {
            throw new InventoryItemError("desktop-menus", "app.palette", "missing Command Palette label");
          }
          items.push({ id: "app.palette", label, source: "menu" });
        }
      }
    }
    if (node.type === "ObjectExpression") {
      const labelNode = objProp(node, "label");
      if (labelNode !== undefined && labelNode.type === "Literal") {
        const label = literalText(labelNode) ?? "";
        if (label.trim() === "") {
          throw new InventoryItemError("desktop-menus", `menu-object#${++seq}`, "blank menu object label");
        }
        items.push({ id: `menu:${label.toLowerCase().replace(/[^a-z0-9]+/gu, "-")}`, label, source: "menu" });
      }
    }
  });

  assertNoDuplicateIds("desktop-menus", shellActionIds, (id) => id);
  assertNoDuplicateIds("desktop-menus", items, (item) => item.id);
  return { items, shellActionIds };
}

function evalKeysDefs(
  root: string,
): readonly { readonly key: string; readonly label?: string; readonly description: string }[] {
  const files = [
    "apps/web/src/ghostty/keys-font.ts",
    "apps/web/src/ghostty/keys-cursor-colors.ts",
    "apps/web/src/ghostty/keys-spacing-behavior.ts",
  ];
  const rows: { readonly key: string; readonly label?: string; readonly description: string }[] = [];
  for (const rel of files) {
    const prog = parseProgram(readFileSync(join(root, rel), "utf8"), rel);
    walkAst(prog, (node) => {
      if (node.type === "ObjectExpression") {
        const keyNode = objProp(node, "key");
        const descNode = objProp(node, "description");
        const labelNode = objProp(node, "label");
        const key = literalText(keyNode);
        const desc = literalText(descNode);
        const label = literalText(labelNode);
        if (key !== undefined && desc !== undefined) {
          rows.push(label === undefined ? { key, description: desc } : { key, label, description: desc });
        }
      }
      if (node.type === "SpreadElement" && isNode(node["argument"]) && node["argument"].type === "CallExpression") {
        const call = node["argument"];
        const callee = call["callee"];
        if (isNode(callee) && callee.type === "MemberExpression" && isNode(callee["object"])) {
          const rawArr = unwrapExpr(callee["object"]);
          if (rawArr !== undefined && rawArr.type === "ArrayExpression" && Array.isArray(rawArr["elements"])) {
            const vals = rawArr["elements"]
              .map((e) => (isNode(e) ? literalText(e) : undefined))
              .filter((v): v is string => v !== undefined);
            for (const v of vals) {
              if (rel.endsWith("keys-font.ts")) {
                rows.push({
                  key: `font-family-${v}`,
                  description: `Families for ${v.replace("-", " ")} text; unset uses font-family.`,
                });
              } else if (rel.endsWith("keys-spacing-behavior.ts")) {
                rows.push({
                  key: `window-padding-${v}`,
                  description: `Padding in pixels on the ${v === "x" ? "left and right" : "top and bottom"}; two values set each side.`,
                });
              }
            }
          }
        }
      }
    });
  }
  return rows;
}

export function extractSettingsItems(root: string): readonly SettingHitItem[] {
  const rel = "apps/web/src/settings/setting-rows.ts";
  const prog = parseProgram(readFileSync(join(root, rel), "utf8"), rel);
  const rowsInit = varInit(prog, "ROWS");
  const items: SettingHitItem[] = [];

  const readRowCall = (call: AstLike, anchor?: string): void => {
    const args = call["arguments"];
    if (!Array.isArray(args)) return;
    const section = isNode(args[0]) ? literalText(args[0]) : undefined;
    const title = isNode(args[1]) ? literalText(args[1]) : undefined;
    const detail = isNode(args[2]) ? literalText(args[2]) : undefined;
    const wordsNode = isNode(args[3]) ? args[3] : undefined;
    if (section === undefined || title === undefined || title.trim() === "") {
      throw new InventoryItemError("web-settings", `${section ?? "?"}:${title ?? "?"}`, "missing section or title");
    }
    if (detail === undefined || detail.trim() === "") {
      throw new InventoryItemError("web-settings", `${section}:${title}`, "missing or empty setting description");
    }
    const words: string[] = [];
    if (wordsNode?.type === "ArrayExpression" && Array.isArray(wordsNode["elements"])) {
      for (const el of wordsNode["elements"]) {
        const w = isNode(el) ? literalText(el) : undefined;
        if (w === undefined || w.trim() === "") {
          throw new InventoryItemError("web-settings", `${section}:${title}`, "non-literal or blank entry in words");
        }
        words.push(w);
      }
    }
    const id = `${section}|${title}|${anchor ?? ""}`;
    items.push(
      anchor === undefined ? { id, section, title, detail, words } : { id, section, title, detail, anchor, words },
    );
  };

  if (rowsInit?.type === "ArrayExpression" && Array.isArray(rowsInit["elements"])) {
    for (const el of rowsInit["elements"]) {
      if (!isNode(el)) continue;
      if (el.type === "CallExpression") {
        readRowCall(el);
      } else if (el.type === "ObjectExpression" && Array.isArray(el["properties"])) {
        let spreadCall: AstLike | undefined;
        let anchor: string | undefined;
        for (const p of el["properties"]) {
          if (
            isNode(p) &&
            p.type === "SpreadElement" &&
            isNode(p["argument"]) &&
            p["argument"].type === "CallExpression"
          ) {
            spreadCall = p["argument"];
          } else if (isNode(p) && p.type === "Property" && propKey(p) === "anchor" && isNode(p["value"])) {
            anchor =
              p["value"].type === "Identifier" && p["value"]["name"] === "AGENT_SKILL_ROW"
                ? "machines-agent-skill"
                : literalText(p["value"]);
          }
        }
        if (spreadCall !== undefined) readRowCall(spreadCall, anchor);
      }
    }
  }

  for (const def of evalKeysDefs(root)) {
    const title = def.label ?? def.key;
    const anchor = `terminal-${def.key}`;
    items.push({
      id: `terminal|${title}|${anchor}`,
      section: "terminal",
      title,
      detail: def.description,
      anchor,
      words: [def.key],
    });
  }

  assertNoDuplicateIds("web-settings", items, (item) => item.id);
  return items;
}

export function verifySettingsParity(expected: readonly SettingHitItem[], actual: readonly SettingHitItem[]): void {
  const expIds = assertNoDuplicateIds("web-settings", expected, (item) => item.id);
  const actIds = assertNoDuplicateIds("web-settings", actual, (item) => item.id);
  const expSet = new Set(expIds);
  const actSet = new Set(actIds);
  for (const id of expSet) {
    if (!actSet.has(id)) throw new InventoryItemError("web-settings", id, "missing SettingHit identity");
  }
  for (const id of actSet) {
    if (!expSet.has(id)) throw new InventoryItemError("web-settings", id, "unexpected SettingHit identity");
  }
  const actualById = new Map(actual.map((item) => [item.id, item]));
  for (const exp of expected) {
    const got = actualById.get(exp.id);
    if (got === undefined) continue;
    if (got.title !== exp.title) throw new InventoryItemError("web-settings", exp.id, `title mismatch: ${got.title}`);
    if (got.detail !== exp.detail)
      throw new InventoryItemError("web-settings", exp.id, `description mismatch: ${got.detail}`);
    if (got.words.length !== exp.words.length || exp.words.some((w, idx) => got.words[idx] !== w)) {
      throw new InventoryItemError("web-settings", exp.id, `words mismatch: [${got.words.join(", ")}]`);
    }
  }
}

export function extractServiceWorkerItems(root: string): {
  readonly answerActions: readonly AnswerActionItem[];
  readonly notificationCopy: readonly NotificationCopyItem[];
} {
  const ndRel = "apps/web/src/push/notice-display.ts";
  const swRel = "apps/web/src/sw.ts";
  const ndProg = parseProgram(readFileSync(join(root, ndRel), "utf8"), ndRel);
  const swProg = parseProgram(readFileSync(join(root, swRel), "utf8"), swRel);

  const actionsInit = varInit(ndProg, "ANSWER_ACTIONS");
  const answerActions: AnswerActionItem[] = [];
  if (actionsInit?.type === "ArrayExpression" && Array.isArray(actionsInit["elements"])) {
    for (const el of actionsInit["elements"]) {
      if (!isNode(el) || el.type !== "ObjectExpression") continue;
      const action = literalText(objProp(el, "action")) ?? "";
      const title = literalText(objProp(el, "title")) ?? "";
      if (action.trim() === "") throw new InventoryItemError("web-service-worker", "ANSWER_ACTIONS", "blank action id");
      if (title.trim() === "")
        throw new InventoryItemError("web-service-worker", action, `blank label for action "${action}"`);
      answerActions.push({ action, title });
    }
  }
  if (answerActions.length === 0) {
    throw new InventoryItemError("web-service-worker", "ANSWER_ACTIONS", "ANSWER_ACTIONS set must be non-empty");
  }
  assertNoDuplicateIds("web-service-worker", answerActions, (a) => a.action);

  const notificationCopy: NotificationCopyItem[] = [];
  walkAst(ndProg, (node) => {
    if (node.type === "CallExpression" && isNode(node["callee"]) && node["callee"]["name"] === "noticeText") {
      notificationCopy.push({
        id: "notice-display:noticeText",
        producer: "noticeText(notice.k, context)",
        text: "noticeText",
      });
    }
  });
  walkAst(swProg, (node) => {
    if (node.type !== "CallExpression") return;
    const callee = node["callee"];
    const name =
      isNode(callee) && callee.type === "MemberExpression" && isNode(callee["property"])
        ? String(callee["property"]["name"] ?? "")
        : "";
    if (name === "showNotification" && Array.isArray(node["arguments"])) {
      const title = isNode(node["arguments"][0]) ? literalText(node["arguments"][0]) : undefined;
      if (title !== undefined)
        notificationCopy.push({ id: "sw:fallback-title", producer: "showNotification.title", text: title });
      const opts = isNode(node["arguments"][1]) ? node["arguments"][1] : undefined;
      const bodyNode = opts?.type === "ObjectExpression" ? objProp(opts, "body") : undefined;
      let body = literalText(bodyNode);
      if (
        body === undefined &&
        bodyNode?.type === "CallExpression" &&
        isNode(bodyNode["callee"]) &&
        bodyNode["callee"]["name"] === "noticeT" &&
        Array.isArray(bodyNode["arguments"])
      ) {
        body = literalText(isNode(bodyNode["arguments"][0]) ? bodyNode["arguments"][0] : undefined);
      }
      if (body !== undefined)
        notificationCopy.push({ id: "sw:fallback-body", producer: "showNotification.body", text: body });
    }
  });
  assertNoDuplicateIds("web-service-worker", notificationCopy, (c) => c.id);
  return { answerActions, notificationCopy };
}

export function verifyDesktopMenusParity(
  expected: { readonly items: readonly MenuSurfaceItem[]; readonly shellActionIds: readonly string[] },
  actual: { readonly items: readonly MenuSurfaceItem[]; readonly shellActionIds: readonly string[] },
): void {
  const expShell = assertNoDuplicateIds("desktop-menus", expected.shellActionIds, (id) => id);
  const actShell = assertNoDuplicateIds("desktop-menus", actual.shellActionIds, (id) => id);
  assertNoDuplicateIds("desktop-menus", expected.items, (item) => item.id);
  assertNoDuplicateIds("desktop-menus", actual.items, (item) => item.id);

  const expShellSet = new Set(expShell);
  const actShellSet = new Set(actShell);
  for (const id of expShellSet) {
    if (!actShellSet.has(id)) throw new InventoryItemError("desktop-menus", id, "missing SHELL_MENU_ACTIONS id");
  }
  for (const id of actShellSet) {
    if (!expShellSet.has(id)) throw new InventoryItemError("desktop-menus", id, "unexpected SHELL_MENU_ACTIONS id");
  }
  const actById = new Map(actual.items.map((item) => [item.id, item]));
  for (const exp of expected.items) {
    const got = actById.get(exp.id);
    if (got === undefined) {
      throw new InventoryItemError("desktop-menus", exp.id, `missing menu item (${exp.label})`);
    }
    if (got.label !== exp.label) {
      throw new InventoryItemError("desktop-menus", exp.id, `menu label mismatch: "${got.label}" !== "${exp.label}"`);
    }
  }
}

export function verifyServiceWorkerParity(
  expected: {
    readonly answerActions: readonly AnswerActionItem[];
    readonly notificationCopy: readonly NotificationCopyItem[];
  },
  actual: {
    readonly answerActions: readonly AnswerActionItem[];
    readonly notificationCopy: readonly NotificationCopyItem[];
  },
): void {
  if (actual.answerActions.length === 0) {
    throw new InventoryItemError("web-service-worker", "ANSWER_ACTIONS", "ANSWER_ACTIONS set must be non-empty");
  }
  const expIds = assertNoDuplicateIds("web-service-worker", expected.answerActions, (a) => a.action);
  const actIds = assertNoDuplicateIds("web-service-worker", actual.answerActions, (a) => a.action);
  assertNoDuplicateIds("web-service-worker", actual.notificationCopy, (c) => c.id);
  const expSet = new Set(expIds);
  const actSet = new Set(actIds);
  for (const id of expSet) {
    if (!actSet.has(id)) throw new InventoryItemError("web-service-worker", id, "missing ANSWER_ACTIONS id");
  }
  const actMap = new Map(actual.answerActions.map((a) => [a.action, a]));
  for (const exp of expected.answerActions) {
    const got = actMap.get(exp.action);
    if (got === undefined || got.title !== exp.title) {
      throw new InventoryItemError(
        "web-service-worker",
        exp.action,
        `ANSWER_ACTIONS label mismatch for "${exp.action}"`,
      );
    }
  }
}

export function extractAllSurfaceItems(root: string): SurfaceItemsSummary {
  const menus = extractDesktopMenuItems(root);
  const webSettings = extractSettingsItems(root);
  const webServiceWorker = extractServiceWorkerItems(root);
  return {
    desktopMenus: menus.items,
    shellMenuActionIds: menus.shellActionIds,
    webSettings,
    webServiceWorker,
  };
}
