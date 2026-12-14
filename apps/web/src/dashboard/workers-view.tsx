import { Badge, cn } from "@doriface/ui";
import { Cpu } from "lucide-react";
import { useEffect, useRef } from "react";
import type { DashboardWorkersProjection } from "../connection/dashboard-types.ts";
import { dashboardStatusLabel, useDashboardT } from "../i18n/catalogs/dashboard.ts";
import { buildFilteredWorkerTree } from "./dashboard-state.ts";

export interface WorkersViewProps {
  readonly workers: DashboardWorkersProjection | null;
  readonly filter: string;
  readonly follow: boolean;
  readonly scrollAnchor: number;
  readonly onScrollAnchor: (top: number) => void;
  readonly onPauseFollow?: (() => void) | undefined;
}

function statusBadgeTone(status: string): "working" | "blocked" | "done" | "neutral" {
  if (status === "running" || status === "in_progress") return "working";
  if (status === "failed" || status === "error" || status === "lost") return "blocked";
  if (status === "completed") return "done";
  return "neutral";
}

export function WorkersView({ workers, filter, follow, scrollAnchor, onScrollAnchor, onPauseFollow }: WorkersViewProps) {
  const t = useDashboardT();
  const scrollRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLLIElement>(null);
  const userScrollingRef = useRef(false);

  useEffect(() => {
    const el = scrollRef.current;
    if (el !== null && scrollAnchor > 0) el.scrollTop = scrollAnchor;
  }, [scrollAnchor]);

  const nodes = workers === null ? [] : buildFilteredWorkerTree(workers.workers, filter);
  const activeId = nodes.find((node) => node.worker.status === "running")?.worker.id ?? null;

  useEffect(() => {
    if (!follow || activeId === null) return;
    const node = activeRef.current;
    if (node !== null && typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "nearest" });
    }
  }, [follow, activeId]);

  const hasFilter = filter.trim() !== "";

  return (
    <section
      aria-label={t("role.workers")}
      data-dashboard-role="workers"
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-border bg-card"
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <Cpu aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <h3 className="text-xs font-semibold text-foreground">{t("role.workers")}</h3>
        </div>
        <span className="font-mono text-2xs tabular-nums text-muted-foreground">
          {workers === null ? 0 : workers.workers.length}
        </span>
      </header>

      {workers?.limited ? (
        <div className="shrink-0 border-b border-border/60 bg-raised/40 px-3 py-1 text-2xs text-muted-foreground">
          {t("workers.limited")}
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
        data-scroll-role="workers"
        className="min-h-0 flex-1 overflow-y-auto px-3 py-2"
      >
        {nodes.length === 0 ? (
          <p className="py-4 text-center text-xs text-muted-foreground">
            {hasFilter ? t("filter.noMatches", { query: filter.trim() }) : t("workers.empty")}
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {nodes.map(({ worker, depth, matchedDirect }) => {
              const isActive = worker.id === activeId;
              const title = worker.description ?? t("workers.unnamed", { id: worker.id });
              return (
                <li
                  key={worker.id}
                  ref={isActive ? activeRef : undefined}
                  data-worker-depth={depth}
                  style={{ paddingLeft: `${String(Math.min(depth, 4) * 14 + 8)}px` }}
                  className={cn(
                    "flex flex-col gap-1 rounded-sm border border-border/70 bg-surface/40 py-1.5 pr-2 text-xs",
                    matchedDirect && "border-status-working/70 bg-selected",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="min-w-0 truncate font-medium text-foreground">{title}</span>
                    <Badge tone={statusBadgeTone(worker.status)}>{dashboardStatusLabel(t, worker.status)}</Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-2xs text-muted-foreground">
                    <span>{worker.id}</span>
                    {worker.agent !== undefined ? <span>{worker.agent}</span> : null}
                    {worker.model !== undefined ? <span>{worker.model}</span> : null}
                    {worker.turns !== undefined || worker.toolCalls !== undefined ? (
                      <span className="tabular-nums">
                        {t("workers.turnsTools", {
                          turns: worker.turns ?? 0,
                          tools: worker.toolCalls ?? 0,
                        })}
                      </span>
                    ) : null}
                  </div>
                  {worker.progress !== undefined ? (
                    <p className="truncate text-2xs text-muted-foreground">{worker.progress}</p>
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
