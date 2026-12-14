import { useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import { Button, Input, Notice, Sheet } from "@doriface/ui";
import { X } from "lucide-react";
import { useState } from "react";
import { MAX_TEXT_BYTES, parseKeyInput } from "../keybar/custom.ts";
import { addFavorite, removeFavorite } from "../keybar/operations.ts";
import type { KeyBarSettings } from "../keybar/settings.ts";
import { keyBarStore } from "../keybar/store.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";
import { listRowClass } from "./settings-layout.tsx";

export interface CustomKeySheetProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly settings: KeyBarSettings;
  readonly readOnly: boolean;
}

/** A key's bytes as they read in a preview: text stays, every other byte becomes its hex escape. */
export function describeBytes(bytes: string): string {
  return [...bytes]
    .map((char) => {
      const code = char.codePointAt(0) ?? 0;
      if (code === 0x20) return "␣";
      if (code > 0x20 && code < 0x7f) return char;
      return `\\x${code.toString(16).padStart(2, "0")}`;
    })
    .join("");
}

/** The person's own keys: a label, what the key sends, and the bytes it will send before it is added. */
export function CustomKeySheet({ open, onOpenChange, settings, readOnly }: CustomKeySheetProps) {
  const st = useSettingsExtraT();
  const [label, setLabel] = useState("");
  const [keys, setKeys] = useState("");
  const [error, setError] = useState<string | null>(null);
  const parsed = keys.trim() === "" ? null : parseKeyInput(keys);
  const preview =
    parsed === null
      ? null
      : parsed.kind === "ok"
        ? st("custom-key-sheet.sends-2", { value1: describeBytes(parsed.key.bytes) })
        : st("custom-key-sheet.sends-3", { reason: parsed.reason });
  const add = (): void => {
    const name = label.trim();
    if (name === "") {
      setError(st("custom-key-sheet.give-the-key-a-label-e-g"));
      return;
    }
    if (parsed === null) {
      setError(st("custom-key-sheet.type-what-this-key-sends-e-g"));
      return;
    }
    if (parsed.kind === "error") {
      setError(parsed.reason);
      return;
    }
    const id = crypto.randomUUID();
    setError(null);
    setLabel("");
    setKeys("");
    void keyBarStore.update((current) => {
      const result = addFavorite(current, { id, label: name, input: keys });
      if (result.kind !== "added") return current;
      trackFeatureUsed("custom_key_saved");
      return result.settings;
    });
  };
  return (
    <Sheet title={st("custom-key-sheet.your-keys")} side="bottom" open={open} onOpenChange={onOpenChange}>
      <div className="flex flex-col gap-4">
        {settings.favorites.length === 0 ? (
          <p className="text-prose text-muted-foreground">{st("custom-key-sheet.no-keys-of-your-own-yet")}</p>
        ) : (
          <ul className="flex flex-col">
            {settings.favorites.map((entry) => (
              <li key={entry.id} data-custom-key={entry.id} className={listRowClass}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base text-foreground">{entry.label}</p>
                  <p className="truncate font-mono text-xs text-muted-foreground">
                    {entry.input} {st("custom-key-sheet.sends")} {describeBytes(entry.bytes)}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  aria-label={st("custom-key-sheet.remove", { label: entry.label })}
                  disabled={readOnly}
                  onClick={() => void keyBarStore.update((current) => removeFavorite(current, entry.id))}
                >
                  <X />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-col gap-2 rounded-md border border-border p-3">
          <Input
            aria-label={st("custom-key-sheet.key-label")}
            placeholder={st("custom-key-sheet.label-e-g-interrupt")}
            value={label}
            disabled={readOnly}
            onValueChange={(next: string) => setLabel(next)}
          />
          <Input
            aria-label={st("custom-key-sheet.keys-it-sends")}
            placeholder={st("custom-key-sheet.ctrl-x-alt-shift-a-f5-pgup")}
            value={keys}
            disabled={readOnly}
            className="font-mono"
            onValueChange={(next: string) => setKeys(next)}
          />
          <p aria-live="polite" className="min-h-4 font-mono text-xs text-muted-foreground">
            {preview ?? ""}
          </p>
          <p className="text-xs text-muted-foreground">
            {st("custom-key-sheet.a-chord-ctrl-x-alt-shift-a")} {MAX_TEXT_BYTES}{" "}
            {st("custom-key-sheet.characters-nothing-here-runs-as-code")}
          </p>
          {error === null ? null : (
            <Notice tone="error" title={st("custom-key-sheet.that-key-was-not-added")}>
              {error}
            </Notice>
          )}
          <Button className="self-start" disabled={readOnly} onClick={add}>
            {st("custom-key-sheet.add-key")}
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
