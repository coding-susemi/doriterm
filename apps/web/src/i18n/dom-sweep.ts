const ALLOW_TOKENS = new Set([
  "Doriterm",
  "doriface",
  "herdr",
  "Claude",
  "Codex",
  "OpenCode",
  "Cursor",
  "Gemini",
  "Grok",
  "Amp",
  "Copilot",
  "Soniox",
  "Ghostty",
  "GitHub",
  "Chrome",
  "Edge",
  "Safari",
  "Apple",
  "macOS",
  "Windows",
  "Linux",
  "iOS",
  "Android",
  "English",
  "pt",
  "ms",
  "px",
  "Cmd",
  "Ctrl",
  "Alt",
  "Shift",
  "Tab",
  "Esc",
  "Enter",
  "Control",
  "Option",
  "Escape",
  "Return",
  "Mac",
  "nord",
  "ctrl",
  "cmd",
  "shift",
  "alt",
  "tab",
  "esc",
  "shifttab",
  "ANSI",
  "RGB",
  "OTLP",
  "URL",
  "HTTP",
  "HTTPS",
  "http",
  "https",
  "SSH",
  "MCP",
  "QR",
  "PWA",
  "UTF",
  "JSON",
  "json",
  "mailto",
  "Bun",
  "Nord",
  "Dracula",
  "Tokyo",
  "Night",
  "arcticicestudio",
  "studio-box",
  "studio",
  "box",
  "localhost",
  "ls",
  "la",
  "alpha",
  "build",
  "pkg",
]);

function decodeEntities(raw: string): string {
  return raw
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&#x27;", "'");
}

export function extractRenderedStrings(html: string): readonly string[] {
  const withoutOpaque = html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ");

  const found: string[] = [];
  const attrRe = /\b(?:aria-label|title|placeholder|alt)="([^"]*)"/gi;
  for (const match of withoutOpaque.matchAll(attrRe)) {
    const val = decodeEntities(match[1] ?? "").trim();
    if (val !== "") found.push(val);
  }
  const textOnly = withoutOpaque.replace(/<[^>]+>/g, "\n");
  for (const chunk of textOnly.split(/\n+/)) {
    const val = decodeEntities(chunk).trim();
    if (val !== "") found.push(val);
  }
  return found;
}

export function findEnglishDomLeaks(
  html: string,
  extraAllow: ReadonlySet<string> = new Set(),
): readonly { readonly text: string; readonly tokens: readonly string[] }[] {
  const leaks: { readonly text: string; readonly tokens: readonly string[] }[] = [];
  for (const text of extractRenderedStrings(html)) {
    const withoutPaths = text.replace(/(?:~|\/[A-Za-z0-9._-]+)(?:\/[A-Za-z0-9._-]+)+/g, " ");
    const words = withoutPaths.match(/[A-Za-z]{2,}/g) ?? [];
    const unexpected = words.filter((w) => !ALLOW_TOKENS.has(w) && !extraAllow.has(w));
    if (unexpected.length > 0) {
      leaks.push({ text, tokens: unexpected });
    }
  }
  return leaks;
}

export function assertNoEnglishDomLeaks(
  surface: string,
  html: string,
  extraAllow: ReadonlySet<string> = new Set(),
): void {
  const leaks = findEnglishDomLeaks(html, extraAllow);
  if (leaks.length > 0) {
    const detail = leaks.map((l) => `${JSON.stringify(l.text)} -> [${l.tokens.join(", ")}]`).join("; ");
    throw new Error(`[${surface}] Unexpected English DOM leak(s) in ko mode: ${detail}`);
  }
}
