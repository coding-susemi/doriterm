import { useFlowsT } from "../i18n/catalogs/flows.ts";
import { cn } from "@doriface/ui";
import { Check } from "lucide-react";

const STEPS = ["flows.pair.stepHost", "flows.pair.stepPair", "flows.pair.stepVerify"] as const;

/** Host · Pair · Verify; the current step is bold and numbered, done steps carry a check. */
export function Steps({ current }: { readonly current: 0 | 1 | 2 }) {
  const t = useFlowsT();
  return (
    <ol aria-label={t("flows.pair.pairSteps")} className="flex items-center justify-center gap-2 text-sm">
      {STEPS.map((step, index) => (
        <li key={step} aria-current={index === current ? "step" : undefined} className="flex items-center gap-2">
          {index > 0 ? <span aria-hidden className="h-px w-6 bg-border" /> : null}
          <span
            className={cn(
              "flex items-center gap-1.5",
              index === current ? "font-semibold text-foreground" : "text-muted-foreground",
            )}
          >
            {index < current ? (
              <Check aria-label={t("flows.pair.doneAria")} className="size-3.5" />
            ) : (
              <span data-numeric>{index + 1}</span>
            )}
            {t(step)}
          </span>
        </li>
      ))}
    </ol>
  );
}
