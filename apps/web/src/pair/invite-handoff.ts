import { getLocale, type Locale } from "@doriface/i18n";
import { flowsT } from "../i18n/catalogs/flows.ts";
import { bridgeMethod } from "../desktop/bridge.ts";

/** Only an expiring invitation crosses the iOS storage partitions; neither private key is exported. */
export async function carryInvite(
  link: string,
  clipboard: Pick<Clipboard, "writeText"> = navigator.clipboard,
): Promise<void> {
  await clipboard.writeText(link);
}

/**
 * The desktop shell's Paste invite, or null in a browser. The app page may not read the clipboard, so the shell reads
 * it on the click and hands over only an invite link (#2656).
 */
export function desktopPasteInvite(
  scope: object = globalThis,
  locale: Locale = getLocale(),
): (() => Promise<string>) | null {
  const paste = bridgeMethod("pasteInvite", scope);
  if (paste === null) return null;
  return async () => {
    const answer: unknown = await paste();
    const field = (key: string): unknown =>
      typeof answer === "object" && answer !== null ? Reflect.get(answer, key) : undefined;
    const link = field("link");
    if (typeof link === "string") return link;
    throw new Error(
      field("refused") === "gesture"
        ? flowsT("flows.pair.clipboardNeedsClick", undefined, locale)
        : flowsT("flows.pair.clipboardNoInvite", undefined, locale),
    );
  };
}

async function readClipboard(clipboard: Pick<Clipboard, "readText">, locale: Locale): Promise<string> {
  try {
    return await clipboard.readText();
  } catch {
    throw new Error(flowsT("flows.pair.clipboardReadFailed", undefined, locale));
  }
}

export async function pasteInvite(
  clipboard: Pick<Clipboard, "readText" | "writeText"> = navigator.clipboard,
  desktop: (() => Promise<string>) | null | undefined = undefined,
  locale: Locale = getLocale(),
): Promise<string> {
  const paste = desktop === undefined ? desktopPasteInvite(globalThis, locale) : desktop;
  const link = paste === null ? await readClipboard(clipboard, locale) : await paste();
  await clipboard.writeText("");
  return link;
}
