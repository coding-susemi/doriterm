import { useFlowsT } from "../i18n/catalogs/flows.ts";
import { Notice } from "@doriface/ui";
import { isIos } from "../device/install.ts";
import type { StorageMark } from "../storage/storage-mark.ts";

/**
 * What Join a mesh says about an empty launch whose marker was there (#3114, #3159). Each case names its one next step:
 * a cleared app joins again, a cleared Safari tab is steered to the Home Screen app (Safari clears a site's storage after
 * 7 days without use; a Home Screen app keeps its own), a mark that never named its container says only that this site's
 * data is gone, and a sibling container says nothing here was lost.
 */
export function StorageMarkNotice({ mark }: { readonly mark: StorageMark }) {
  const t = useFlowsT();
  switch (mark.kind) {
    case "new":
      return null;
    case "cleared":
      if (mark.container === null) {
        return (
          <div data-storage-mark="cleared">
            <Notice tone="warning" title={t("flows.pair.siteStorageCleared")}>
              {t(isIos() ? "flows.pair.oldSiteClearedIos" : "flows.pair.oldSiteClearedBrowser")}{" "}
              {t("flows.pair.machinesUntouched")} {t("flows.pair.rejoinInvite")}
            </Notice>
          </div>
        );
      }
      return mark.container === "tab" ? (
        <div data-storage-mark="cleared-tab">
          <Notice
            tone="warning"
            title={isIos() ? t("flows.pair.safariDataCleared") : t("flows.pair.browserDataCleared")}
          >
            {isIos() ? t("flows.pair.safariStorageExplanation") : t("flows.pair.browserStorageExplanation")}
            {t("flows.pair.machinesUntouched")}
          </Notice>
        </div>
      ) : (
        <div data-storage-mark="cleared-app">
          <Notice tone="warning" title={t("flows.pair.deviceStorageCleared")}>
            {t(
              isIos()
                ? mark.kept === "kept"
                  ? "flows.pair.iosAppClearedKept"
                  : "flows.pair.iosAppCleared"
                : mark.kept === "kept"
                  ? "flows.pair.browserAppClearedKept"
                  : "flows.pair.browserAppCleared",
            )}{" "}
            {t("flows.pair.machinesUntouched")} {t("flows.pair.rejoinInvite")}
          </Notice>
        </div>
      );
    case "sibling":
      return (
        <div data-storage-mark={`sibling-${mark.from}`}>
          <Notice
            tone="info"
            title={mark.from === "tab" ? t("flows.pair.appJoinsSeparately") : t("flows.pair.homeScreenStillJoined")}
          >
            {mark.from === "tab" ? t("flows.pair.homeAppSeparateStorage") : t("flows.pair.tabSeparateStorage")}
          </Notice>
        </div>
      );
  }
}
