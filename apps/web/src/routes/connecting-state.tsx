import { useFlowsT } from "../i18n/catalogs/flows.ts";
import { EmptyState, Spinner, useShownAfter } from "@doriface/ui";

/** "Connecting to your host", once the connect has taken a second: a quick one shows nothing at all (#2768). */
export function ConnectingState() {
  const t = useFlowsT();
  const shown = useShownAfter(true);
  return shown ? (
    <EmptyState
      icon={<Spinner />}
      title={t("flows.routes.connecting")}
      description={t("flows.routes.openingSession")}
    />
  ) : null;
}
