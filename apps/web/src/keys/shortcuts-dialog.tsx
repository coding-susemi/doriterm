import { useDevicesKeysT } from "../i18n/catalogs/devices-keys.ts";
import { Dialog, ShortcutList, useLocale } from "@doriface/ui";
import { useEffect, useMemo } from "react";
import { resolveKeymap } from "./keymap.ts";
import { useOverrides } from "./keymap-store.ts";
import { shortcutGroups } from "./shortcut-groups.ts";
import { closeShortcuts, useShortcutsShown } from "./shortcuts-store.ts";
import { currentPlatform } from "./trigger.ts";
import { useOverlayActive } from "./use-overlay-active.ts";

/** The shortcuts dialog while app.help has it shown; each shell's action handler toggles it. */
export function ShortcutsHelp() {
  useEffect(() => closeShortcuts, []);
  const shown = useShortcutsShown();
  const active = useOverlayActive(closeShortcuts);
  return shown && active ? <ShortcutsDialog onClose={closeShortcuts} /> : null;
}

export interface ShortcutsDialogProps {
  readonly onClose: () => void;
}

/** herdr-app's app.help: the keymap in force, read-only; Settings > Keybindings is where a key changes. */
export function ShortcutsDialog({ onClose }: ShortcutsDialogProps) {
  const t = useDevicesKeysT();
  const locale = useLocale();
  const overrides = useOverrides();
  const groups = useMemo(() => {
    const platform = currentPlatform();
    return shortcutGroups(resolveKeymap(platform, overrides), platform, locale);
  }, [overrides, locale]);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      finalFocus={() => true}
      title={t("keys.dialog.title")}
      description={t("keys.dialog.description")}
      className="w-[min(36rem,calc(100%-2rem))]"
    >
      <ShortcutList groups={groups} />
    </Dialog>
  );
}
