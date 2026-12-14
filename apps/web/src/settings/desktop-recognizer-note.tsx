import { useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import { Button } from "@doriface/ui";
import { useEffect, useState } from "react";
import type { DesktopDictation, DictationReach } from "../voice/desktop-recognizer.ts";
import { serverLanguages, useServerLanguages } from "../voice/server-languages.ts";
import { languageName, recognitionLanguage } from "../voice/voice-settings.ts";
import { useVoiceSettings } from "../voice/voice-store.ts";

/**
 * Where the system recognizes `lang`, read again whenever the window comes back into focus, so a language macOS has
 * downloaded meanwhile (System Settings > Keyboard > Dictation) reads as on this Mac without a reload. Null until read.
 */
function useReach(native: DesktopDictation, lang: string): DictationReach | null {
  const [reach, setReach] = useState<{ readonly lang: string; readonly reach: DictationReach } | null>(null);
  useEffect(() => {
    let live = true;
    const read = async () => {
      const next = await native.reach(lang);
      if (live) setReach({ lang, reach: next });
    };
    const reread = () => void read();
    reread();
    window.addEventListener("focus", reread);
    return () => {
      live = false;
      window.removeEventListener("focus", reread);
    };
  }, [native, lang]);
  return reach?.lang === lang ? reach.reach : null;
}

/**
 * Where the desktop app's recognizer sends the chosen language's audio. "Never leaves" is said only for a language the
 * system recognizes on this computer; a Mac without the language's on-device download says, before any dictation, that
 * the audio goes to Apple's servers, how to keep it on the Mac, and that Soniox is the other way.
 */
export function DesktopRecognizerNote({ native, className }: { native: DesktopDictation; className: string }) {
  const st = useSettingsExtraT();
  const settings = useVoiceSettings();
  const lang = recognitionLanguage(settings, navigator.language);
  const name = languageName(lang);
  const reach = useReach(native, lang);
  const allowed = useServerLanguages().includes(lang);
  if (native.unavailableReason === "device-windows") {
    return (
      <p data-voice-on-mac className={className}>
        {st("desktop-recognizer-note.windows-sapi-recognizes-speech-on-this-computer")}
      </p>
    );
  }
  if (reach === null) return null;
  const download = st("desktop-recognizer-note.to-keep-it-on-this-mac-add", { name: name });
  return (
    <div data-voice-on-mac={reach} className={className}>
      {reach === "device" ? st("desktop-recognizer-note.macos-recognizes-on-this-mac-the-audio", { name: name }) : null}
      {reach === "server"
        ? st("desktop-recognizer-note.this-mac-has-no-on-device-recognizer", {
            name: name,
            value3: allowed
              ? st("desktop-recognizer-note.you-allowed-that-for", { name: name })
              : st("desktop-recognizer-note.dictation-asks-before-the-first-time"),
            download: download,
          })
        : null}
      {reach === "none" ? st("desktop-recognizer-note.macos-can-t-recognize-on-this-mac", { name: name }) : null}
      {reach === "server" && allowed ? (
        <Button variant="secondary" size="sm" className="mt-2 flex" onClick={() => serverLanguages.revoke(lang)}>
          {st("desktop-recognizer-note.ask-before-using-apple-s-servers")}
        </Button>
      ) : null}
    </div>
  );
}
