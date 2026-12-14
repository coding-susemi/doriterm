import type { Terminal } from "@doriface/protocol";
import type { DashboardStateV1 } from "@doriface/protocol/panels";
import { cn, Notice } from "@doriface/ui";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { DashboardSnapshot } from "../connection/dashboard-types.ts";
import type {
  DashboardStreamClient,
  DashboardStreamPhase,
  DashboardStreamState,
} from "../connection/dashboard-stream.ts";
import { useDashboardT } from "../i18n/catalogs/dashboard.ts";
import type { StorageLike } from "../storage/guarded.ts";
import type { PanelActions } from "../workspace/pane-kinds.tsx";
import { CollabView } from "./collab-view.tsx";
import { DagView } from "./dag-view.tsx";
import {
  DASHBOARD_ROLES,
  type DashboardDevicePrefs,
  type DashboardRole,
  loadDashboardDevicePrefs,
  saveDashboardDevicePrefs,
} from "./dashboard-state.ts";
import { DashboardToolbar, useCompactDashboardViewport } from "./dashboard-toolbar.tsx";
import { TodoView } from "./todo-view.tsx";
import { WorkersView } from "./workers-view.tsx";

export interface DashboardPaneProps {
  readonly binding: DashboardStateV1;
  readonly snapshot?: DashboardSnapshot | null | undefined;
  readonly stream?: DashboardStreamClient | undefined;
  readonly streamState?: DashboardStreamState | undefined;
  readonly actions?: Pick<PanelActions, "show" | "showBeside"> | undefined;
  readonly tab?: string | undefined;
  readonly pane?: string | undefined;
  readonly terminalAddress?: string | null | undefined;
  readonly liveTerminals?: readonly Terminal[] | undefined;
  readonly viewportWidth?: number | undefined;
  readonly storage?: StorageLike | undefined;
  readonly heading?: boolean | undefined;
}

const nothing = (): (() => void) => () => undefined;

function containsNode(container: EventTarget, target: EventTarget | null): boolean {
  if (target === null) return false;
  if (target === container) return true;
  if ("contains" in container && typeof container.contains === "function") {
    return Boolean(container.contains(target as Node));
  }
  let current: { readonly parentNode?: unknown } | null = target as { readonly parentNode?: unknown };
  while (current !== null && current !== undefined) {
    if (current === container) return true;
    current = (current.parentNode as { readonly parentNode?: unknown } | null | undefined) ?? null;
  }
  return false;
}

export function DashboardPane({
  binding,
  snapshot: snapshotProp,
  stream,
  streamState: streamStateProp,
  viewportWidth,
  storage,
  heading = true,
}: DashboardPaneProps) {
  const t = useDashboardT();
  const isCompact = useCompactDashboardViewport(viewportWidth);

  const subscribedStream = useSyncExternalStore(
    stream?.subscribeListener ?? nothing,
    () => stream?.getSnapshot() ?? streamStateProp ?? null,
    () => stream?.getSnapshot() ?? streamStateProp ?? null,
  );

  const activeStream = subscribedStream ?? streamStateProp ?? null;
  const snapshot = snapshotProp !== undefined ? snapshotProp : (activeStream?.snapshot ?? null);
  const streamPhase: DashboardStreamPhase = activeStream?.phase ?? (snapshot !== null ? "open" : "idle");

  const [prefs, setPrefs] = useState<DashboardDevicePrefs>(() => loadDashboardDevicePrefs(binding, storage));
  const [follow, setFollow] = useState(true);
  const focusedInsideRef = useRef(false);

  useEffect(() => {
    setPrefs(loadDashboardDevicePrefs(binding, storage));
    setFollow(true);
  }, [binding.sourceCoreId, binding.sourceId, binding.sessionId, binding.on, storage]);

  const updatePrefs = useCallback(
    (updater: (prev: DashboardDevicePrefs) => DashboardDevicePrefs) => {
      setPrefs((prev) => {
        const next = updater(prev);
        saveDashboardDevicePrefs(binding, next, storage);
        return next;
      });
    },
    [binding, storage],
  );

  const handlePauseFollow = useCallback(() => {
    setFollow(false);
  }, []);

  const handleRoleSelect = (role: DashboardRole) => {
    updatePrefs((prev) => ({ ...prev, activeRole: role }));
  };

  const handleScrollAnchor = useCallback(
    (role: DashboardRole, top: number) => {
      updatePrefs((prev) =>
        prev.scrollAnchors[role] === top ? prev : { ...prev, scrollAnchors: { ...prev.scrollAnchors, [role]: top } },
      );
    },
    [updatePrefs],
  );

  const renderRoleView = (role: DashboardRole) => {
    switch (role) {
      case "todo":
        return (
          <TodoView
            todo={snapshot?.todo ?? null}
            filter=""
            follow={follow}
            completedExpanded={prefs.completedExpanded}
            onToggleCompleted={() => updatePrefs((prev) => ({ ...prev, completedExpanded: !prev.completedExpanded }))}
            scrollAnchor={prefs.scrollAnchors.todo}
            onScrollAnchor={(top) => handleScrollAnchor("todo", top)}
            onPauseFollow={handlePauseFollow}
          />
        );
      case "collab":
        return (
          <CollabView
            collab={snapshot?.collab ?? null}
            filter=""
            follow={follow}
            scrollAnchor={prefs.scrollAnchors.collab}
            onScrollAnchor={(top) => handleScrollAnchor("collab", top)}
            onPauseFollow={handlePauseFollow}
          />
        );
      case "workers":
        return (
          <WorkersView
            workers={snapshot?.workers ?? null}
            filter=""
            follow={follow}
            scrollAnchor={prefs.scrollAnchors.workers}
            onScrollAnchor={(top) => handleScrollAnchor("workers", top)}
            onPauseFollow={handlePauseFollow}
          />
        );
      case "dag":
        return (
          <DagView
            dag={snapshot?.dag ?? null}
            filter=""
            follow={follow}
            scrollAnchor={prefs.scrollAnchors.dag}
            onScrollAnchor={(top) => handleScrollAnchor("dag", top)}
            onPauseFollow={handlePauseFollow}
          />
        );
    }
  };

  return (
    <section
      aria-label={t("pane.title")}
      data-dashboard-pane=""
      data-layout={isCompact ? "phone-tabs" : "desktop-4pane"}
      data-ratios={isCompact ? undefined : "28:28:30"}
      data-follow={follow ? "on" : "off"}
      onWheelCapture={(event) => {
        if (event.deltaY !== 0) handlePauseFollow();
      }}
      onPointerDownCapture={handlePauseFollow}
      onFocusCapture={() => {
        focusedInsideRef.current = true;
        handlePauseFollow();
      }}
      onBlurCapture={(event) => {
        if (event.relatedTarget === null || !containsNode(event.currentTarget, event.relatedTarget)) {
          focusedInsideRef.current = false;
          setFollow(true);
        }
      }}
      onPointerLeave={(event) => {
        const activeEl = typeof document !== "undefined" ? document.activeElement : null;
        const stillFocused =
          focusedInsideRef.current ||
          (activeEl !== null && activeEl !== event.currentTarget && containsNode(event.currentTarget, activeEl));
        if (!stillFocused) setFollow(true);
      }}
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden bg-background p-2.5"
    >
      <DashboardToolbar heading={heading} streamPhase={streamPhase} />

      {snapshot?.bindingError !== undefined ? (
        <Notice tone="warning" title={t("error.binding", { detail: snapshot.bindingError })} />
      ) : null}

      {isCompact ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          <div role="tablist" aria-label={t("pane.title")} className="grid shrink-0 grid-cols-4 gap-1">
            {DASHBOARD_ROLES.map((role) => {
              const selected = prefs.activeRole === role;
              return (
                <button
                  key={role}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-role-tab={role}
                  onClick={() => handleRoleSelect(role)}
                  className={cn(
                    "h-8 rounded-sm border px-2 text-xs font-medium transition-colors",
                    selected
                      ? "border-border bg-selected text-foreground"
                      : "border-transparent bg-surface text-muted-foreground hover:bg-hover",
                  )}
                >
                  {t(`role.${role}`)}
                </button>
              );
            })}
          </div>
          <div role="tabpanel" className="flex min-h-0 flex-1 flex-col">
            {renderRoleView(prefs.activeRole)}
          </div>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_minmax(0,1.25fr)] gap-2">
          <div className="flex min-h-0 flex-col">{renderRoleView("todo")}</div>
          <div
            data-desktop-columns="28:28:30"
            style={{ gridTemplateColumns: "28fr 28fr 30fr" }}
            className="grid min-h-0 gap-2"
          >
            {renderRoleView("collab")}
            {renderRoleView("workers")}
            {renderRoleView("dag")}
          </div>
        </div>
      )}
    </section>
  );
}
