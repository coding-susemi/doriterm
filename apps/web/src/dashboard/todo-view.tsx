import { Badge, Button, cn, EmptyState, Notice } from "@doriface/ui";
import { Check, Circle, CircleDot, ListTodo, X } from "lucide-react";
import { useEffect, useRef } from "react";
import type {
  DashboardTodoPhase,
  DashboardTodoProjection,
  DashboardTodoStatus,
} from "../connection/dashboard-types.ts";
import { useDashboardT } from "../i18n/catalogs/dashboard.ts";
import { filterTodoPhases } from "./dashboard-state.ts";

export interface TodoViewProps {
  readonly todo: DashboardTodoProjection | null;
  readonly filter: string;
  readonly follow: boolean;
  readonly completedExpanded: boolean;
  readonly onToggleCompleted: () => void;
  readonly scrollAnchor: number;
  readonly onScrollAnchor: (top: number) => void;
  readonly onPauseFollow?: (() => void) | undefined;
}

function isClosedPhase(phase: DashboardTodoPhase): boolean {
  return (
    phase.tasks.length > 0 && phase.tasks.every((task) => task.status === "completed" || task.status === "abandoned")
  );
}

function StatusGlyph({ status }: { readonly status: DashboardTodoStatus }) {
  switch (status) {
    case "completed":
      return <Check aria-hidden className="size-3.5 shrink-0 text-status-done-text" />;
    case "in_progress":
      return <CircleDot aria-hidden className="size-3.5 shrink-0 text-status-working-text" />;
    case "abandoned":
      return <X aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
    case "pending":
      return <Circle aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
  }
}

export function TodoView({
  todo,
  filter,
  follow,
  completedExpanded,
  onToggleCompleted,
  scrollAnchor,
  onScrollAnchor,
  onPauseFollow,
}: TodoViewProps) {
  const t = useDashboardT();
  const scrollRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef<HTMLLIElement>(null);
  const userScrollingRef = useRef(false);

  useEffect(() => {
    const el = scrollRef.current;
    if (el !== null && scrollAnchor > 0) el.scrollTop = scrollAnchor;
  }, [scrollAnchor]);

  const targetKey = todo?.target?.key ?? null;
  useEffect(() => {
    if (!follow || targetKey === null) return;
    const node = targetRef.current;
    if (node !== null && typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "nearest" });
    }
  }, [follow, targetKey]);

  if (todo === null) {
    return (
      <section aria-label={t("role.todo")} className="flex min-h-0 flex-1 flex-col overflow-hidden bg-card">
        <EmptyState icon={<ListTodo />} title={t("todo.availability.waiting")} className="py-6" />
      </section>
    );
  }

  const filteredPhases = filterTodoPhases(todo.phases, filter);
  const hasFilter = filter.trim() !== "";
  const visiblePhases = hasFilter
    ? filteredPhases
    : completedExpanded
      ? filteredPhases
      : filteredPhases.filter((phase) => !isClosedPhase(phase));
  const hasClosedPhases = todo.phases.some(isClosedPhase);

  const availabilityBadgeTone =
    todo.availability === "current" ? "working" : todo.availability === "empty" ? "neutral" : "neutral";

  return (
    <section
      aria-label={t("role.todo")}
      data-dashboard-role="todo"
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-border bg-card"
    >
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <ListTodo aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <h3 className="text-xs font-semibold text-foreground">{t("role.todo")}</h3>
          <Badge tone={availabilityBadgeTone}>{t(`todo.availability.${todo.availability}`)}</Badge>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-2xs tabular-nums text-muted-foreground">
            {t("todo.summary", {
              closed: todo.counts.closed,
              total: todo.counts.total,
              completed: todo.counts.completed,
              dropped: todo.counts.dropped,
            })}
          </span>
          {hasClosedPhases && !hasFilter ? (
            <Button size="sm" variant="ghost" className="h-6 px-1.5 text-2xs" onClick={onToggleCompleted}>
              {completedExpanded ? t("todo.hideCompleted") : t("todo.showCompleted")}
            </Button>
          ) : null}
        </div>
      </header>

      <div className="shrink-0 border-b border-border/70 bg-raised/50 px-3 py-1.5 text-xs">
        <span className="font-semibold text-muted-foreground">{t("todo.now")}: </span>
        <span className="text-foreground">{todo.target !== null ? todo.target.content : t("todo.idle")}</span>
      </div>

      {todo.ask !== null ? (
        <div className="shrink-0 px-3 pt-2">
          <Notice tone="info" title={t("todo.ask")}>
            {todo.ask.text}
          </Notice>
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
        data-scroll-role="todo"
        className="min-h-0 flex-1 overflow-y-auto px-3 py-2"
      >
        {visiblePhases.length === 0 ? (
          <p className="py-4 text-center text-xs text-muted-foreground">
            {hasFilter ? t("filter.noMatches", { query: filter.trim() }) : t(`todo.availability.${todo.availability}`)}
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            {visiblePhases.map((phase, phaseIdx) => (
              <div key={`${phase.name}-${String(phaseIdx)}`} className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2 border-b border-border/50 pb-1">
                  <span className="truncate text-xs font-semibold text-foreground">{phase.name}</span>
                  <span className="font-mono text-2xs tabular-nums text-muted-foreground">
                    {phase.tasks.filter((task) => task.status === "completed" || task.status === "abandoned").length}/
                    {phase.tasks.length}
                  </span>
                </div>
                <ul className="flex flex-col gap-1">
                  {phase.tasks.map((task, taskIdx) => {
                    const isTarget =
                      todo.target !== null &&
                      todo.target.phaseName === phase.name &&
                      todo.target.content === task.content &&
                      todo.target.status === task.status;
                    return (
                      <li
                        key={`${phase.name}-${String(taskIdx)}-${task.content}`}
                        ref={isTarget ? targetRef : undefined}
                        data-follow-target={isTarget ? "true" : undefined}
                        className={cn(
                          "flex items-start gap-2 rounded-sm px-2 py-1 text-xs",
                          isTarget && "bg-selected font-medium text-foreground",
                          task.status === "abandoned" && "text-muted-foreground line-through",
                        )}
                      >
                        <span className="mt-0.5">
                          <StatusGlyph status={task.status} />
                        </span>
                        <span className="min-w-0 flex-1 break-words">{task.content}</span>
                        <span className="shrink-0 text-2xs text-muted-foreground">
                          {t(`todo.status.${task.status}`)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
