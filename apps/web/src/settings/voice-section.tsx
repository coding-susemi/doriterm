import { settingsExtraT, useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import { Notice, SegmentedControl } from "@doriface/ui";
import { desktopDictation } from "../voice/desktop-recognizer.ts";
import type { Engine } from "../voice/voice-settings.ts";
import { DesktopRecognizerNote } from "./desktop-recognizer-note.tsx";
import { engineChoices, type ShownEngine, shownEngine } from "./engine-choices.ts";
import { useVoiceSettings, voiceStore } from "../voice/voice-store.ts";
import { captionClass, rowDetailClass, SectionHeader, sectionStackClass } from "./settings-layout.tsx";
import { SonioxSettings } from "./soniox-settings.tsx";
import { TestDictation } from "./test-dictation.tsx";
import { VoiceLanguages } from "./voice-languages.tsx";
import { inDesktopApp, type VoiceBlocked, voiceBlocked } from "./voice-support.ts";

function getEngineNote(): Readonly<Record<Engine, string>> {
  return {
    ask: settingsExtraT("voice-section.the-browser-recognizes-speech-the-first-dictation"),
    device: settingsExtraT("voice-section.only-the-browser-s-on-device-recognizer"),
    service: settingsExtraT("voice-section.the-browser-sends-the-audio-to-its"),
    soniox: settingsExtraT("voice-section.soniox-turns-speech-into-text-in-real"),
  };
}

function getBlocked(): Readonly<Record<VoiceBlocked, string>> {
  return {
    unsupported: settingsExtraT("voice-section.this-browser-has-no-speech-recognition-so"),
    insecure: settingsExtraT("voice-section.the-browser-only-listens-on-a-secure"),
    desktop: settingsExtraT("voice-section.the-desktop-app-can-t-dictate-yet"),
    "desktop-windows": settingsExtraT("voice-section.the-windows-app-can-t-dictate-yet"),
  };
}

const noteClass = `max-w-measure px-(--settings-caption-inset) text-pretty ${rowDetailClass}`;

/**
 * Settings > Voice input as mockup P6 draws it: the speech engine, where its audio goes, the Soniox rows when Soniox
 * is chosen, the languages, and a test take. Where the page cannot listen at all it says so instead (#391).
 */
export function VoiceSection() {
  const st = useSettingsExtraT();
  const settings = useVoiceSettings();
  const blocked = voiceBlocked(window);
  const native = blocked === null ? desktopDictation() : null;
  const desktop = inDesktopApp(window);
  const shown = shownEngine(settings.engine, desktop);
  const listens = blocked === null || settings.engine === "soniox";
  const notice =
    blocked === null ? null : (
      <Notice tone="info" title={st("voice-section.dictation-isn-t-available-here")}>
        {getBlocked()[blocked]}
      </Notice>
    );
  return (
    <div className={sectionStackClass}>
      {/* On a phone the page's own title names the section; wide, this heading does. */}
      <div className="max-md:hidden">
        <SectionHeader title={st("voice-section.voice-input")} />
      </div>
      {blocked === "insecure" ? (
        notice
      ) : (
        <>
          <section aria-labelledby="voice-engine" className="flex flex-col gap-3">
            <h3 id="voice-engine" className={captionClass}>
              {st("voice-section.speech-engine")}
            </h3>
            <SegmentedControl<ShownEngine>
              label={st("voice-section.speech-engine")}
              options={engineChoices(desktop)}
              value={shown}
              onValueChange={(next) => voiceStore.update({ engine: next })}
              className="w-full rounded-full [&>button]:rounded-full"
            />
            {/* The app's own recognizer is the system's, which the note under it names; the browser's notes do not apply. */}
            {desktop && shown === "device" ? null : (
              <p data-engine-note className={noteClass}>
                {getEngineNote()[settings.engine]}
              </p>
            )}
            {native !== null && shown === "device" ? (
              <DesktopRecognizerNote native={native} className={noteClass} />
            ) : null}
          </section>
          {notice}
          {settings.engine === "soniox" ? <SonioxSettings /> : null}
          {listens ? <VoiceLanguages /> : null}
          {/* Soniox and the browser are different recognizers, so switching between them starts a new dictation. */}
          {listens ? <TestDictation key={settings.engine === "soniox" ? "soniox" : "browser"} /> : null}
        </>
      )}
    </div>
  );
}
