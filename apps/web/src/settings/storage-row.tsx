import { useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import { Button, SettingRow } from "@doriface/ui";
import { useState } from "react";
import { isIos } from "../device/install.ts";
import { keepStorage, type StorageKeeping, useStorageKeeping } from "../storage/keep-storage.ts";
import { type Container, currentContainer } from "../storage/storage-mark.ts";

export type StorageVerdict = "kept" | "best-effort" | "safari-tab";

/**
 * What Settings says about this app's storage. A Safari tab on iOS loses its script storage after 7 days without use
 * whatever persist() answered (WebKit's cap exempts only a Home Screen app), so there it says that, not "Kept" (#3249).
 */
export function storageVerdict(
  keeping: StorageKeeping | null,
  container: Container,
  ios: boolean,
): StorageVerdict | null {
  if (ios && container === "tab") return "safari-tab";
  if (keeping === "kept") return "kept";
  return keeping === "best-effort" ? "best-effort" : null;
}

export function StorageRow() {
  const st = useSettingsExtraT();
  const keeping = useStorageKeeping();
  const [askedAgain, setAskedAgain] = useState(false);
  const verdict = storageVerdict(keeping, currentContainer(), isIos());
  switch (verdict) {
    case null:
      return null;
    case "safari-tab":
      return (
        <div data-storage-verdict={verdict}>
          <SettingRow
            title={st("storage-row.storage")}
            description={st("storage-row.may-be-cleared-safari-removes-a-website")}
            control={null}
          />
        </div>
      );
    case "kept":
      return (
        <div data-storage-verdict={verdict}>
          <SettingRow
            title={st("storage-row.storage")}
            description={st("storage-row.kept-the-browser-keeps-this-app-s")}
            control={null}
          />
        </div>
      );
    case "best-effort":
      return (
        <div data-storage-verdict={verdict}>
          <SettingRow
            inline
            title={st("storage-row.storage")}
            description={
              askedAgain
                ? st("storage-row.still-may-be-cleared-the-browser-decides")
                : st("storage-row.may-be-cleared-the-browser-can-remove")
            }
            control={
              askedAgain ? null : (
                <Button
                  size="sm"
                  onClick={() =>
                    void keepStorage()
                      .finally(() => setAskedAgain(true))
                      .catch(() => undefined)
                  }
                >
                  {st("storage-row.ask-to-keep")}
                </Button>
              )
            }
          />
        </div>
      );
  }
}
