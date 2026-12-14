import type { DashboardStateV1 } from "@doriface/protocol/panels";
import { Badge, Button, IconButton, Input } from "@doriface/ui";
import { Crosshair, ExternalLink, Eye, EyeOff, LayoutDashboard, X } from "lucide-react";
import type { DashboardStreamPhase } from "../connection/dashboard-stream.ts";
import { useDashboardT } from "../i18n/catalogs/dashboard.ts";
import { widthTier } from "../layout/width-tier.ts";
import { useSyncExternalStore } from "react";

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
  readonly sessionId: DashboardStateV1["sessionId"];
  readonly filter: string;
  readonly follow: boolean;
  readonly onFilterChange: (value: string) => void;
  readonly onToggleFollow: () => void;
  readonly onFocusTerminal: () => void;
  readonly onOpenTerminal: () => void;
}

function streamBadgeTone(phase: DashboardStreamPhase): "working" | "blocked" | "done" | "neutral" {
  if (phase === "open") return "done";
  if (phase === "connecting" || phase === "resyncing") return "working";
  if (phase === "error") return "blocked";
  return "neutral";
}

export function DashboardToolbar({
  heading,
  streamPhase,
  sessionId,
  filter,
  follow,
  onFilterChange,
  onToggleFollow,
  onFocusTerminal,
  onOpenTerminal,
}: DashboardToolbarProps) {
  const t = useDashboardT();
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-2 rounded-md border border-border bg-surface px-2.5 py-1.5">
      {heading ? (
        <div className="flex items-center gap-1.5">
          <LayoutDashboard aria-hidden className="size-4 text-muted-foreground" />
          <h2 className="text-sm font-semibold text-foreground">{t("pane.title")}</h2>
        </div>
      ) : null}
      <Badge tone={streamBadgeTone(streamPhase)}>{t(`stream.${streamPhase}`)}</Badge>
      <span className="hidden font-mono text-2xs text-muted-foreground sm:inline">
        {t("binding.sessionLabel")}: {sessionId}
      </span>

      <div className="relative flex min-w-36 flex-1 items-center sm:max-w-64">
        <Input
          type="search"
          value={filter}
          aria-label={t("toolbar.filterLabel")}
          placeholder={t("toolbar.filterPlaceholder")}
          onChange={(event) => onFilterChange(event.currentTarget.value)}
          className="h-7 pr-7 text-xs"
        />
        {filter !== "" ? (
          <IconButton
            label={t("toolbar.clearFilter")}
            icon={<X />}
            className="absolute right-0.5 size-6 [&_svg:not([data-slot=spinner])]:size-3"
            onClick={() => onFilterChange("")}
          />
        ) : null}
      </div>

      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          variant={follow ? "primary" : "secondary"}
          aria-label={t("toolbar.followAria")}
          aria-pressed={follow}
          className="h-7 gap-1 px-2 text-xs"
          onClick={onToggleFollow}
        >
          {follow ? <Eye aria-hidden className="size-3.5" /> : <EyeOff aria-hidden className="size-3.5" />}
          <span>{follow ? t("toolbar.followOn") : t("toolbar.followOff")}</span>
        </Button>
        <Button size="sm" variant="secondary" className="h-7 gap-1 px-2 text-xs" onClick={onFocusTerminal}>
          <Crosshair aria-hidden className="size-3.5" />
          <span>{t("toolbar.focusTerminal")}</span>
        </Button>
        <Button size="sm" variant="secondary" className="h-7 gap-1 px-2 text-xs" onClick={onOpenTerminal}>
          <ExternalLink aria-hidden className="size-3.5" />
          <span>{t("toolbar.openTerminal")}</span>
        </Button>
      </div>
    </header>
  );
}
