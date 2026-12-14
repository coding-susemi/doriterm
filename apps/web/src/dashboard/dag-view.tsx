import { Badge, cn, Notice } from "@doriface/ui";
import { Network } from "lucide-react";
import { useEffect, useRef } from "react";
import type { DashboardDagProjection } from "../connection/dashboard-types.ts";
import { dashboardStatusLabel, useDashboardT } from "../i18n/catalogs/dashboard.ts";
import { filterDagRuns } from "./dashboard-state.ts";

export interface DagViewProps {
  readonly dag: DashboardDagProjection | null;
  readonly filter: string;
  readonly follow: boolean;
  readonly scrollAnchor: number;
  readonly onScrollAnchor: (top: number) => void;
  readonly onPauseFollow?: (() => void) | undefined;
}

function nodeTone(state: string): "working" | "blocked" | "done" | "neutral" {
  if (state === "running" || state === "scheduled") return "working";
  if (state === "failed" || state === "blocked") return "blocked";
  if (state === "completed") return "done";
  return "neutral";
}

export function DagView({ dag, filter, follow, scrollAnchor, onScrollAnchor, onPauseFollow }: DagViewProps) {
  const t = useDashboardT();
  const scrollRef = useRef<HTMLDivElement>(null);
  const runningRef = useRef<HTMLDivElement>(null);
  const userScrollingRef = useRef(false);

  useEffect(() => {
    const el = scrollRef.current;
    if (el !== null && scrollAnchor > 0) el.scrollTop = scrollAnchor;
  }, [scrollAnchor]);

  const runs = dag === null ? [] : filterDagRuns(dag.runs, filter);
  const runningNodeId = runs.flatMap((run) => run.nodes).find((node) => node.state === "running")?.id ?? null;

  useEffect(() => {
    if (!follow || runningNodeId === null) return;
    const node = runningRef.current;
    if (node !== null && typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "nearest" });
    }
  }, [follow, runningNodeId]);

  const hasFilter = filter.trim() !== "";

  return (
    <section
      aria-label={t("role.dag")}
      data-dashboard-role="dag"
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-border bg-card"
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <Network aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <h3 className="text-xs font-semibold text-foreground">{t("role.dag")}</h3>
        </div>
        <span className="font-mono text-2xs tabular-nums text-muted-foreground">
          {dag === null ? 0 : dag.runs.length}
        </span>
      </header>

      {dag?.limited ? (
        <div className="shrink-0 border-b border-border/60 bg-raised/40 px-3 py-1 text-2xs text-muted-foreground">
          {t("dag.limited")}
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
        data-scroll-role="dag"
        className="min-h-0 flex-1 overflow-y-auto px-3 py-2"
      >
        {runs.length === 0 ? (
          <p className="py-4 text-center text-xs text-muted-foreground">
            {hasFilter ? t("filter.noMatches", { query: filter.trim() }) : t("dag.empty")}
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            {runs.map((run) => (
              <div key={run.runId} className="flex flex-col gap-1.5 rounded-sm border border-border/70 p-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-foreground">{run.name || run.runKey}</span>
                  <Badge tone={nodeTone(run.status)}>{dashboardStatusLabel(t, run.status)}</Badge>
                </div>
                {run.cycleIsolated ? (
                  <Notice tone="error" title={t("dag.cycleWarning")}>
                    {run.error}
                  </Notice>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {run.layers.map((layer, layerIndex) => (
                      <div key={`${run.runId}-layer-${String(layerIndex)}`} className="flex flex-col gap-1">
                        <span className="text-2xs font-medium text-muted-foreground">
                          {t("dag.layerLabel", { index: layerIndex + 1 })}
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {layer.map((node) => {
                            const isRunning = node.id === runningNodeId;
                            return (
                              <div
                                key={node.id}
                                ref={isRunning ? runningRef : undefined}
                                className={cn(
                                  "flex items-center gap-1.5 rounded-sm border border-border bg-surface px-2 py-1 text-xs",
                                  isRunning && "border-status-working",
                                )}
                              >
                                <span className="max-w-44 truncate text-foreground">{node.label}</span>
                                <Badge tone={nodeTone(node.state)}>{dashboardStatusLabel(t, node.state)}</Badge>
                                {node.attempt > 0 ? (
                                  <span className="font-mono text-2xs tabular-nums text-muted-foreground">
                                    {t("dag.attempt", { count: node.attempt })}
                                  </span>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
