import { settingsExtraT, useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import { SettingRow, Switch } from "@doriface/ui";
import { useEffect, useState } from "react";
import type { BackgroundSetting } from "../desktop/bridge.ts";

function getTitle() {
  return settingsExtraT("background-row.keep-running-in-the-background");
}

/**
 * The desktop app's Keep running in the background (#1500). The switch waits for the shell's saved answer before it
 * takes a click, and goes back when the shell did not keep a change.
 */
export function BackgroundRow({ setting }: { readonly setting: BackgroundSetting }) {
  const st = useSettingsExtraT();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    setting.read().then(
      (saved) => live && setEnabled(saved),
      (error: unknown) => console.error(`run in background: ${String(error)}`),
    );
    return () => {
      live = false;
    };
  }, [setting]);
  const change = (checked: boolean): void => {
    setEnabled(checked);
    setting.set(checked).then(
      (kept) => kept || setEnabled(!checked),
      (error: unknown) => {
        console.error(`run in background: ${String(error)}`);
        setEnabled(!checked);
      },
    );
  };
  const hidden = setting.mac
    ? st("background-row.closing-the-window-also-removes-doriterm-from")
    : st("background-row.closing-the-window-keeps-doriterm-running-without");
  return (
    <SettingRow
      inline
      title={getTitle()}
      description={st("background-row.so-your-phone-stays-connected-to-this", { hidden: hidden })}
      control={
        <Switch
          aria-label={getTitle()}
          checked={enabled ?? false}
          disabled={enabled === null}
          onCheckedChange={change}
        />
      }
    />
  );
}
