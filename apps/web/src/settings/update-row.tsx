import { useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import { Button, SettingRow } from "@doriface/ui";
import type { PendingUpdate } from "../update/update-store.ts";

export function UpdateRow({ update }: { readonly update: PendingUpdate }) {
  const st = useSettingsExtraT();
  const restart = update.apply === "restart";
  const title =
    update.version === undefined
      ? st("update-row.a-new-version-is-ready")
      : st("update-row.doriterm-is-ready", { version: update.version });
  return (
    <SettingRow
      inline
      title={title}
      description={
        restart ? st("update-row.doriterm-restarts-to-install-it") : st("update-row.this-page-reloads-to-use-it")
      }
      control={
        <Button variant="primary" onClick={update.run}>
          {restart ? st("update-row.restart-to-update") : st("update-row.reload-to-update")}
        </Button>
      }
    />
  );
}
