import { type LocalePreference } from "@doriface/i18n";
import {
  type MotionStyle,
  AA_GRAPHIC,
  ansiTextContrast,
  Button,
  IconButton,
  Notice,
  SegmentedControl,
  SettingRow,
  Switch,
  ThemeBrowser,
  type ThemeOption,
} from "@doriface/ui";
import { Minus, Plus } from "lucide-react";
import { useRef, useState } from "react";
import {
  appearanceStore,
  themeChoices,
  useAppearance,
  type AppearanceMode,
  type Density,
  type TerminalAppearance,
} from "../appearance/appearance.ts";
import { DEFAULT_APPEARANCE } from "../appearance/stored.ts";
import { useSystemReducedMotion } from "../appearance/use-system-reduced-motion.ts";
import { useTerminalConfig } from "../ghostty/config-store.ts";
import { isDefault, single } from "../ghostty/config.ts";
import { setWebLocalePreference, useLocalePreference, useWebLocale, useWebT } from "../i18n/index.ts";
import { useActionKeys } from "../keys/use-action-keys.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";
import { useDarkScheme } from "../terminal/use-dark-scheme.ts";
import { stepTerminalFont } from "../workspace/terminal-text-size.ts";
import { importThemeFile } from "./import-theme.ts";
import { LANGUAGE_ROW } from "./setting-rows.ts";

const DEFAULT_PICKS: ReadonlySet<string> = new Set([DEFAULT_APPEARANCE.dark, DEFAULT_APPEARANCE.light]);

/** The Animation style; the system's Reduce Motion holds it at Off and says so. */
function AnimationRow() {
  const t = useWebT();
  const appearance = useAppearance();
  const systemReduces = useSystemReducedMotion();
  const motions = [
    { value: "snappy", label: t("settings.appearance.motionSnappy") },
    { value: "natural", label: t("settings.appearance.motionNatural") },
    { value: "off", label: t("settings.appearance.motionOff") },
  ] as const satisfies readonly { value: MotionStyle; label: string }[];
  return (
    <SettingRow
      title={t("settings.appearance.animation")}
      description={systemReduces ? t("settings.appearance.animationReduced") : t("settings.appearance.animationDesc")}
      control={
        <SegmentedControl
          label={t("settings.appearance.animation")}
          value={systemReduces ? "off" : appearance.motion}
          options={motions}
          disabled={systemReduces}
          onValueChange={(motion) => appearanceStore.update({ motion })}
        />
      }
    />
  );
}

/**
 * The terminals' text size beside the other display choices, stepped as the zoom keys step it; Settings > Terminal has
 * the same font-size among its other keys.
 */
function TextSizeRow() {
  const t = useWebT();
  const config = useTerminalConfig();
  const smaller = useActionKeys("app.zoom_out");
  const larger = useActionKeys("app.zoom_in");
  return (
    <SettingRow
      title={t("settings.appearance.textSize")}
      description={t("settings.appearance.textSizeDesc")}
      control={
        <div className="flex items-center gap-1">
          <IconButton
            label={t("settings.appearance.smallerText")}
            {...(smaller === undefined ? {} : { keys: smaller })}
            icon={<Minus />}
            onClick={() => stepTerminalFont("app.zoom_out")}
          />
          <output data-numeric className="min-w-14 text-center text-sm text-foreground tabular-nums">
            {single(config, "font-size")} pt
          </output>
          <IconButton
            label={t("settings.appearance.largerText")}
            {...(larger === undefined ? {} : { keys: larger })}
            icon={<Plus />}
            onClick={() => stepTerminalFont("app.zoom_in")}
          />
          <Button
            variant="ghost"
            disabled={isDefault(config, "font-size")}
            onClick={() => stepTerminalFont("app.zoom_reset")}
          >
            {t("settings.appearance.reset")}
          </Button>
        </div>
      }
    />
  );
}

/** Light/dark mode, a dark and a light pick from the theme library, density, text size, and herdr-app theme import. */
export function AppearanceSection() {
  const t = useWebT();
  const appearance = useAppearance();
  const locale = useWebLocale();
  const localePref = useLocalePreference();
  const systemDark = useDarkScheme();
  const picker = useRef<HTMLInputElement | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const modes = [
    { value: "system", label: t("settings.appearance.modeSystem") },
    { value: "light", label: t("settings.appearance.modeLight") },
    { value: "dark", label: t("settings.appearance.modeDark") },
  ] as const satisfies readonly { value: AppearanceMode; label: string }[];
  const terminals = [
    { value: "dark", label: t("settings.appearance.termDark") },
    { value: "app", label: t("settings.appearance.termApp") },
  ] as const satisfies readonly { value: TerminalAppearance; label: string }[];
  const densities = [
    { value: "compact", label: t("settings.appearance.densityCompact") },
    { value: "comfortable", label: t("settings.appearance.densityComfortable") },
    { value: "spacious", label: t("settings.appearance.densitySpacious") },
  ] as const satisfies readonly { value: Density; label: string }[];
  const languages = [
    { value: "system", label: t("settings.appearance.langSystem") },
    { value: "ko", label: t("settings.appearance.langKo") },
    { value: "en", label: t("settings.appearance.langEn") },
  ] as const satisfies readonly { value: LocalePreference; label: string }[];
  const options: ThemeOption[] = [...themeChoices(appearance.custom)].map(([id, { name, source, theme }]) => ({
    id,
    name,
    source: DEFAULT_PICKS.has(id) ? t("settings.appearance.defaultBadge", { source }) : source,
    theme,
  }));
  /** The picks the terminals draw with: only the dark one while they stay dark. */
  const terminalPicks = appearance.terminal === "dark" ? [appearance.dark] : [appearance.dark, appearance.light];
  /** Picks whose ANSI text colours fall under 3:1 on their own background, as their project ships them. */
  const faint = options
    .filter((option) => terminalPicks.includes(option.id))
    .filter((option) => ansiTextContrast(option.theme) < AA_GRAPHIC)
    .map((option) => option.name);
  const shownKind = appearance.mode === "system" ? (systemDark ? "dark" : "light") : appearance.mode;

  return (
    <div className="flex flex-col">
      <SettingRow
        id={LANGUAGE_ROW}
        title={t("settings.appearance.language")}
        description={t("settings.appearance.languageDesc")}
        control={
          <SegmentedControl
            label={t("settings.appearance.language")}
            value={localePref}
            options={languages}
            onValueChange={(next) => {
              setWebLocalePreference(next);
            }}
          />
        }
      />
      <SettingRow
        title={t("settings.appearance.title")}
        description={t("settings.appearance.desc")}
        control={
          <SegmentedControl
            label={t("settings.appearance.title")}
            value={appearance.mode}
            options={modes}
            onValueChange={(mode) => appearanceStore.update({ mode })}
          />
        }
      />
      <ThemeBrowser
        options={options}
        dark={appearance.dark}
        light={appearance.light}
        defaultKind={shownKind}
        onPick={(id, kind) => {
          trackFeatureUsed("theme_change");
          appearanceStore.update({ [kind]: id, mode: appearance.mode === "system" ? "system" : kind });
        }}
        className={faint.length === 0 ? "border-b border-border" : ""}
      />
      {faint.length === 0 ? null : (
        <p role="note" className="border-b border-border pb-3 text-prose text-pretty text-muted-foreground">
          {t(faint.length === 1 ? "settings.appearance.faintNoteSingle" : "settings.appearance.faintNotePlural", {
            names: faint.join(locale === "ko" ? ", " : " and "),
          })}
        </p>
      )}
      <SettingRow
        title={t("settings.appearance.terminal")}
        description={t("settings.appearance.terminalDesc")}
        control={
          <SegmentedControl
            label={t("settings.appearance.terminalAria")}
            value={appearance.terminal}
            options={terminals}
            onValueChange={(terminal) => appearanceStore.update({ terminal })}
          />
        }
      />
      <SettingRow
        title={t("settings.appearance.density")}
        description={t("settings.appearance.densityDesc")}
        control={
          <SegmentedControl
            label={t("settings.appearance.density")}
            value={appearance.density}
            options={densities}
            onValueChange={(density) => appearanceStore.update({ density })}
          />
        }
      />
      <AnimationRow />
      <TextSizeRow />
      <SettingRow
        inline
        title={t("settings.appearance.showWordmark")}
        description={t("settings.appearance.showWordmarkDesc")}
        control={
          <Switch
            aria-label={t("settings.appearance.showWordmark")}
            checked={appearance.showWordmark}
            onCheckedChange={(showWordmark) => appearanceStore.update({ showWordmark })}
          />
        }
      />
      <SettingRow
        title={t("settings.appearance.importTheme")}
        description={t("settings.appearance.importThemeDesc")}
        control={
          <>
            <input
              ref={picker}
              type="file"
              accept="application/json,.json"
              aria-label={t("settings.appearance.themeFile")}
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file === undefined) return;
                importThemeFile(file, appearance).then(
                  () => setImportError(null),
                  (cause: unknown) => setImportError(cause instanceof Error ? cause.message : String(cause)),
                );
              }}
            />
            <Button onClick={() => picker.current?.click()}>{t("settings.appearance.chooseFile")}</Button>
          </>
        }
      />
      {importError === null ? null : (
        <Notice tone="error" title={t("settings.appearance.badTheme")}>
          {importError}
        </Notice>
      )}
    </div>
  );
}
