import { Button } from "@doriface/ui";
import { useState } from "react";
import { readReattachCounts, resetReattachCounts } from "./reattach-counts.ts";
import { usePanelsRuntimeT } from "../i18n/catalogs/panels-runtime.ts";

/** The /perf page's count of how reattaches ended on this device (reattach-counts.ts, #2033). */
export function ReattachCountsPanel({ className }: { readonly className: string }) {
  const t = usePanelsRuntimeT();
  const [counts, setCounts] = useState(readReattachCounts);
  return (
    <section role="group" aria-label={t("reattach-counts-panel.reattach-history")} className={className}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-medium">{t("reattach-counts-panel.reattach-history")}</h2>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            resetReattachCounts();
            setCounts(readReattachCounts());
          }}
        >
          {t("reattach-counts-panel.reset")}
        </Button>
      </div>
      <div
        role="status"
        aria-label={t("reattach-counts-panel.reattach-counts")}
        className="flex flex-wrap gap-3 font-mono text-xs"
      >
        <span>
          {t("reattach-counts-panel.nothing-missed")} {counts.none}
        </span>
        <span>
          {t("reattach-counts-panel.read-back")} {counts.recovered}
        </span>
        <span>
          {t("reattach-counts-panel.gap")} {counts.gap}
        </span>
        <span>
          {t("reattach-counts-panel.lines-added")} {counts.lines}
        </span>
      </div>
    </section>
  );
}
