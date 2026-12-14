import { useDevicesKeysT } from "../i18n/catalogs/devices-keys.ts";
import type { MeshStatus } from "@doriface/protocol";
import { Notice, useLocale } from "@doriface/ui";
import { logFillingText } from "./log-capacity.ts";

export function LogFillingBanner({ status }: { readonly status: MeshStatus }) {
  const t = useDevicesKeysT();
  const text = logFillingText(status.records?.count, useLocale());
  if (text === undefined) return null;
  return (
    <div data-mesh-banner="log-filling">
      <Notice tone="warning" title={t("mesh.logWarnTitle")}>
        {text}
      </Notice>
    </div>
  );
}
