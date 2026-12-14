import { useLocale } from "@doriface/ui";
import type { Locale } from "@doriface/i18n";
import { keyDescription, keyLabel, keySupportReason } from "../ghostty/keys-font.ts";
import { settingsExtraT, useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import { Badge, Button, IconButton, Notice, SettingRow, TerminalPreview, cn, type TerminalLine } from "@doriface/ui";
import { asSentence } from "../storage/sentence.ts";
import { RotateCcw } from "lucide-react";
import { useState } from "react";
import { EMPTY_CONFIG, effective, isDefault, withValues, withoutKey, type TerminalConfig } from "../ghostty/config.ts";
import { terminalConfigStore, useTerminalConfig, useTerminalConfigError } from "../ghostty/config-store.ts";
import { KEYS } from "../ghostty/keys.ts";
import { type Group, type KeyDef } from "../ghostty/schema.ts";
import { KeyControl } from "./terminal-control.tsx";
import { ImportExport } from "./terminal-import.tsx";
import { SettingsToolbar, Subgroup, sectionStackClass } from "./settings-layout.tsx";

const GROUPS: readonly Group[] = ["font", "cursor", "colors", "spacing", "behavior"];

function getPreview(): readonly TerminalLine[] {
  return [
    [
      { text: "$ ", color: 2 },
      { text: "bun test", bold: true },
      { text: settingsExtraT("terminal-section.fi-ff-ligatures"), dim: true },
    ],
    [
      { text: "✓ ", color: 2 },
      { text: "parse.test.ts" },
      { text: settingsExtraT("terminal-section.12-pass"), dim: true },
    ],
    [
      { text: "✗ ", color: 1 },
      { text: "trigger.test.ts" },
      { text: settingsExtraT("terminal-section.1-fail"), color: 3 },
    ],
    [
      { text: "0 ", color: 0 },
      { text: "1 ", color: 1 },
      { text: "2 ", color: 2 },
      { text: "3 ", color: 3 },
      { text: "4 ", color: 4 },
      { text: "5 ", color: 5 },
      { text: "6 ", color: 6 },
      { text: "7 ", color: 7 },
      { text: "8 ", color: 8 },
      { text: "9 ", color: 9 },
      { text: "10 ", color: 10 },
      { text: "11 ", color: 11 },
      { text: "12 ", color: 12 },
      { text: "13 ", color: 13 },
      { text: "14 ", color: 14 },
      { text: "15", color: 15 },
    ],
    [{ text: "$ ", color: 2 }],
  ];
}

function matches(def: KeyDef, query: string, locale: Locale): boolean {
  const needle = query.trim().toLowerCase();
  return (
    needle === "" ||
    def.key.includes(needle) ||
    def.label?.toLowerCase().includes(needle) === true ||
    def.description.toLowerCase().includes(needle) ||
    keyLabel(def, locale).toLowerCase().includes(needle) ||
    keyDescription(def, locale).toLowerCase().includes(needle)
  );
}

function KeyRow({
  def,
  config,
  readOnly,
}: {
  readonly def: KeyDef;
  readonly config: TerminalConfig;
  readonly readOnly: boolean;
}) {
  const st = useSettingsExtraT();
  const locale = useLocale();
  const [invalid, setInvalid] = useState<string | null>(null);
  const unsupported = def.support.level === "unsupported";
  const changed = !isDefault(config, def.key);
  return (
    <SettingRow
      id={`terminal-${def.key}`}
      className="items-start"
      {...(def.label === undefined ? {} : { configKey: def.key })}
      title={
        <span className="flex flex-wrap items-center gap-2 font-mono">
          {keyLabel(def, locale)}
          {unsupported ? <Badge>{st("terminal-section.not-applied")}</Badge> : null}
          {def.support.level === "new-terminals" ? <Badge>{st("terminal-section.new-terminals")}</Badge> : null}
          {/* On the title's line, so the control below has the row's whole width (#2920 review); hidden, not removed,
              while the key is at its default, so nothing moves when it shows. */}
          <IconButton
            label={st("terminal-section.reset", { key: def.key })}
            disabled={readOnly}
            icon={<RotateCcw />}
            className={cn("ml-auto", !changed && "invisible")}
            onClick={() => void terminalConfigStore.update((current) => withoutKey(current, def.key))}
          />
        </span>
      }
      description={
        <>
          {keyDescription(def, locale)}
          {unsupported ? ` ${keySupportReason(def, locale)}` : null}
          {invalid === null ? null : <span className="block text-destructive">{invalid}</span>}
        </>
      }
      control={
        <KeyControl
          def={def}
          values={effective(config, def.key)}
          disabled={unsupported || readOnly}
          onCommit={(values) => {
            setInvalid(null);
            void terminalConfigStore.update((current) => withValues(current, def.key, values));
          }}
          onInvalid={setInvalid}
        />
      }
    />
  );
}

/** Every Ghostty key the renderer knows, grouped, searchable, with a live preview above. */
export function TerminalSection() {
  const st = useSettingsExtraT();
  const locale = useLocale();
  const config = useTerminalConfig();
  const storageError = useTerminalConfigError();
  const [query, setQuery] = useState("");
  const shown = KEYS.filter((def) => matches(def, query, locale));
  return (
    <div className={sectionStackClass}>
      {storageError === null ? null : (
        <Notice tone="error" title={st("terminal-section.terminal-settings-could-not-be-read-from")}>
          {st("terminal-section.changes-are-not-saved-so-the-stored")} {asSentence(storageError.message)}
        </Notice>
      )}
      <div className="wterm overflow-hidden rounded-lg border border-border" data-terminal-preview>
        <TerminalPreview
          label={st("terminal-section.preview-of-the-terminal-with-these-settings")}
          cursor
          lines={getPreview()}
          className="font-(family-name:--term-font-family) text-(length:--term-font-pixels) leading-(--term-row-height)"
        />
      </div>
      <SettingsToolbar
        name={st("terminal-section.terminal-settings")}
        placeholder={st("terminal-section.keys-e-g-cursor")}
        query={query}
        onQuery={setQuery}
        actions={<ImportExport readOnly={storageError !== null} />}
        reset={
          <Button
            size="sm"
            variant="ghost"
            disabled={config.size === 0 || storageError !== null}
            onClick={() => void terminalConfigStore.update(() => EMPTY_CONFIG)}
          >
            {st("terminal-section.reset-all")}
          </Button>
        }
      />
      {GROUPS.map((group) => {
        const defs = shown.filter((def) => def.group === group);
        if (defs.length === 0) return null;
        return (
          <Subgroup key={group} id={`terminal-group-${group}`} title={st(`ghostty.group.${group}`)}>
            {defs.map((def) => (
              <KeyRow key={def.key} def={def} config={config} readOnly={storageError !== null} />
            ))}
          </Subgroup>
        );
      })}
      {shown.length === 0 ? (
        <p className="text-prose text-muted-foreground">{st("terminal-section.no-setting-matches", { query })}</p>
      ) : null}
    </div>
  );
}
