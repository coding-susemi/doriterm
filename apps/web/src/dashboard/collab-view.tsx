import { Badge, cn } from "@doriface/ui";
import { MessageSquare } from "lucide-react";
import { useEffect, useRef } from "react";
import type { DashboardCollabProjection } from "../connection/dashboard-types.ts";
import { dashboardKindLabel, useDashboardT } from "../i18n/catalogs/dashboard.ts";
import { filterCollabCards } from "./dashboard-state.ts";

export interface CollabViewProps {
  readonly collab: DashboardCollabProjection | null;
  readonly filter: string;
  readonly follow: boolean;
  readonly scrollAnchor: number;
  readonly onScrollAnchor: (top: number) => void;
  readonly onPauseFollow?: (() => void) | undefined;
}

export function CollabView({ collab, filter, follow, scrollAnchor, onScrollAnchor, onPauseFollow }: CollabViewProps) {
  const t = useDashboardT();
  const scrollRef = useRef<HTMLDivElement>(null);
  const latestRef = useRef<HTMLLIElement>(null);
  const userScrollingRef = useRef(false);

  useEffect(() => {
    const el = scrollRef.current;
    if (el !== null && scrollAnchor > 0) el.scrollTop = scrollAnchor;
  }, [scrollAnchor]);

  const cards = collab === null ? [] : filterCollabCards(collab.cards, filter);
  const latestId = cards.at(-1)?.id ?? cards.length;
  useEffect(() => {
    if (!follow || cards.length === 0) return;
    const node = latestRef.current;
    if (node !== null && typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "nearest" });
    }
  }, [follow, latestId, cards.length]);

  const advisor = collab?.advisor;
  const advisorKey =
    advisor?.state === "on"
      ? "collab.advisorOn"
      : advisor?.state === "off"
        ? "collab.advisorOff"
        : "collab.advisorNone";
  const advisorTone = advisor?.state === "on" ? "working" : "neutral";
  const hasFilter = filter.trim() !== "";

  return (
    <section
      aria-label={t("role.collab")}
      data-dashboard-role="collab"
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-border bg-card"
    >
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <MessageSquare aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <h3 className="text-xs font-semibold text-foreground">{t("role.collab")}</h3>
          <Badge tone={advisorTone}>{t(advisorKey)}</Badge>
        </div>
        {advisor !== undefined && advisor.state !== "none" ? (
          <span className="font-mono text-2xs tabular-nums text-muted-foreground">
            {t("collab.advisorStats", { consults: advisor.consults, stops: advisor.stops })}
          </span>
        ) : null}
      </header>

      {collab?.limited && cards.length > 0 ? (
        <div className="shrink-0 border-b border-border/60 bg-raised/40 px-3 py-1 text-2xs text-muted-foreground">
          {t("collab.limited")}
        </div>
      ) : null}

      <div
        ref={scrollRef}
        onWheel={(event) => {
          if (follow && event.deltaY !== 0) onPauseFollow?.();
        }}
        onPointerDown={() => {
          userScrollingRef.current = true;
        }}
        onTouchMove={() => {
          if (follow) onPauseFollow?.();
        }}
        onScroll={(event) => {
          if (userScrollingRef.current && follow) {
            userScrollingRef.current = false;
            onPauseFollow?.();
          }
          onScrollAnchor(event.currentTarget.scrollTop);
        }}
        data-scroll-role="collab"
        className="min-h-0 flex-1 overflow-y-auto px-3 py-2"
      >
        {cards.length === 0 ? (
          <p className="py-4 text-center text-xs text-muted-foreground">
            {hasFilter ? t("filter.noMatches", { query: filter.trim() }) : t("collab.empty")}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {cards.map((card, index) => {
              const isLast = index === cards.length - 1;
              const badgeTone = card.ok === true ? "done" : card.ok === false ? "blocked" : "neutral";
              return (
                <li
                  key={`${card.id ?? "card"}-${String(index)}`}
                  ref={isLast ? latestRef : undefined}
                  className={cn(
                    "flex flex-col gap-1 rounded-sm border border-border/70 bg-surface/50 px-2.5 py-1.5 text-xs",
                    isLast && follow && "border-status-working/60",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone={badgeTone}>{dashboardKindLabel(t, card.kind)}</Badge>
                    {card.id !== undefined ? (
                      <span className="truncate font-mono text-2xs text-muted-foreground">{card.id}</span>
                    ) : null}
                  </div>
                  <p className="break-words text-foreground">{card.summary}</p>
                  {card.reply !== null ? (
                    <div className="mt-0.5 border-l-2 border-border pl-2 text-2xs text-muted-foreground">
                      <span className="font-semibold text-foreground">{t("collab.replyPrefix")}: </span>
                      <span>{card.reply.summary}</span>
                      {card.reply.latencyMs !== null ? (
                        <span className="ml-1.5 font-mono tabular-nums">
                          ({t("collab.latencyMs", { ms: card.reply.latencyMs })})
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
