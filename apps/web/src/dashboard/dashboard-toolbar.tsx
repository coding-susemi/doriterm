import { Badge, Button } from "@doriface/ui";
import { Eye, EyeOff, LayoutDashboard } from "lucide-react";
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
  readonly follow: boolean;
  readonly onToggleFollow: () => void;
}

function streamBadgeTone(phase: DashboardStreamPhase): "working" | "blocked" | "done" | "neutral" {
  if (phase === "open") return "done";
  if (phase === "connecting" || phase === "resyncing") return "working";
  if (phase === "error") return "blocked";
  return "neutral";
}

export function DashboardToolbar({ heading, streamPhase, follow, onToggleFollow }: DashboardToolbarProps) {
  const t = useDashboardT();
  return (
    <header className="flex shrink-0 items-center justify-between gap-2 rounded-md border border-border bg-surface px-2 py-1">
      <div className="flex min-w-0 items-center gap-1.5">
        {heading ? (
          <div className="flex items-center gap-1.5">
            <LayoutDashboard aria-hidden className="size-3.5 text-muted-foreground" />
            <h2 className="text-xs font-semibold text-foreground">{t("pane.title")}</h2>
          </div>
        ) : null}
        {streamPhase === "open" ? (
          <span
            aria-label={t("stream.open")}
            title={t("stream.open")}
            className="inline-flex items-center gap-1 text-2xs text-muted-foreground"
          >
            <span aria-hidden className="size-1.5 rounded-full bg-status-done-text" />
            <span>{t("stream.open")}</span>
          </span>
        ) : (
          <Badge tone={streamBadgeTone(streamPhase)}>{t(`stream.${streamPhase}`)}</Badge>
        )}
      </div>

      <Button
        size="sm"
        variant={follow ? "primary" : "secondary"}
        aria-label={t("toolbar.followAria")}
        aria-pressed={follow}
        className="h-6 gap-1 px-2 text-2xs"
        onClick={onToggleFollow}
      >
        {follow ? <Eye aria-hidden className="size-3" /> : <EyeOff aria-hidden className="size-3" />}
        <span>{follow ? t("toolbar.followOn") : t("toolbar.followOff")}</span>
      </Button>
    </header>
  );
}
