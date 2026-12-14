import { Badge } from "@doriface/ui";
import { LayoutDashboard } from "lucide-react";
import { useSyncExternalStore } from "react";
import type { DashboardStreamPhase } from "../connection/dashboard-stream.ts";
import { useDashboardT } from "../i18n/catalogs/dashboard.ts";
import { widthTier } from "../layout/width-tier.ts";

function subscribeViewport(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return () => undefined;
  window.addEventListener("resize", listener);
  return () => window.removeEventListener("resize", listener);
}

function readWindowCompact(): boolean {
  if (typeof window === "undefined" || typeof window.innerWidth !== "number") return false;
  const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  const screenSize =
    window.screen !== undefined ? window.screen : { width: window.innerWidth, height: window.innerHeight };
  return (
    widthTier({
      width: window.innerWidth,
      screen: { width: screenSize.width, height: screenSize.height },
      coarse,
    }) === "compact"
  );
}

export function useCompactDashboardViewport(overrideWidth: number | undefined): boolean {
  const windowCompact = useSyncExternalStore(subscribeViewport, readWindowCompact, () => false);
  return overrideWidth !== undefined ? overrideWidth < 600 : windowCompact;
}

export interface DashboardToolbarProps {
  readonly heading: boolean;
  readonly streamPhase: DashboardStreamPhase;
}

function streamBadgeTone(phase: DashboardStreamPhase): "working" | "blocked" | "done" | "neutral" {
  if (phase === "open") return "done";
  if (phase === "connecting" || phase === "resyncing") return "working";
  if (phase === "error") return "blocked";
  return "neutral";
}

export function DashboardToolbar({ heading, streamPhase }: DashboardToolbarProps) {
  const t = useDashboardT();
  const showStatus = streamPhase !== "open" && streamPhase !== "idle";

  if (!heading && !showStatus) return null;

  if (!heading) {
    return (
      <div data-dashboard-status="" className="flex shrink-0 items-center px-0.5">
        <Badge tone={streamBadgeTone(streamPhase)}>{t(`stream.${streamPhase}`)}</Badge>
      </div>
    );
  }

  return (
    <header
      data-dashboard-toolbar=""
      className="flex shrink-0 items-center justify-between gap-2 rounded-md border border-border bg-surface px-2 py-1"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <div className="flex items-center gap-1.5">
          <LayoutDashboard aria-hidden className="size-3.5 text-muted-foreground" />
          <h2 className="text-xs font-semibold text-foreground">{t("pane.title")}</h2>
        </div>
        {showStatus ? <Badge tone={streamBadgeTone(streamPhase)}>{t(`stream.${streamPhase}`)}</Badge> : null}
      </div>
    </header>
  );
}
