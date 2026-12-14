import type { Terminal } from "@doriface/protocol";
import type { DashboardStateV1 } from "@doriface/protocol/panels";
import { cn, Notice } from "@doriface/ui";
import { use, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { DashboardSnapshot } from "../connection/dashboard-types.ts";
import type {
  DashboardStreamClient,
  DashboardStreamPhase,
  DashboardStreamState,
} from "../connection/dashboard-stream.ts";
import { type DashboardKey, useDashboardT } from "../i18n/catalogs/dashboard.ts";
import { NO_TERMINALS } from "../roster/terminals-state.ts";
import type { StorageLike } from "../storage/guarded.ts";
import type { PanelActions } from "../workspace/pane-kinds.tsx";
import { LiveTerminalsContext } from "../workspace/use-shown.ts";
import { CollabView } from "./collab-view.tsx";
import { DagView } from "./dag-view.tsx";
import {
  DASHBOARD_ROLES,
  type DashboardDevicePrefs,
  type DashboardRole,
  loadDashboardDevicePrefs,
  normalizeNfcQuery,
  saveDashboardDevicePrefs,
  validateOwnedTerminal,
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

export function DashboardPane({
  binding,
  snapshot: snapshotProp,
  stream,
  streamState: streamStateProp,
  actions,
  tab,
  pane,
  terminalAddress = null,
  liveTerminals: liveTerminalsProp,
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
  const live = use(LiveTerminalsContext);
  const contextTerminals = useSyncExternalStore(
    live?.subscribe ?? nothing,
    () => (live?.state ?? NO_TERMINALS).terminals,
    () => (live?.state ?? NO_TERMINALS).terminals,
  );
  const liveTerminals = liveTerminalsProp ?? contextTerminals;

  const activeStream = subscribedStream ?? streamStateProp ?? null;
  const snapshot = snapshotProp !== undefined ? snapshotProp : (activeStream?.snapshot ?? null);
  const streamPhase: DashboardStreamPhase = activeStream?.phase ?? (snapshot !== null ? "open" : "idle");

  const [prefs, setPrefs] = useState<DashboardDevicePrefs>(() => loadDashboardDevicePrefs(binding, storage));
  const [actionErrorKey, setActionErrorKey] = useState<DashboardKey | null>(null);

  useEffect(() => {
    setPrefs(loadDashboardDevicePrefs(binding, storage));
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

  const handleToggleFollow = () => {
    updatePrefs((prev) => ({ ...prev, follow: !prev.follow }));
  };

  const handleFilterChange = (value: string) => {
    const normalized = normalizeNfcQuery(value);
    updatePrefs((prev) => ({ ...prev, filter: normalized }));
  };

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

  const handleTerminalAction = (mode: "focus" | "open") => {
    setActionErrorKey(null);
    if (actions === undefined) {
      setActionErrorKey("error.actionsUnavailable");
      return;
    }
    const validation = validateOwnedTerminal(terminalAddress, {
      liveTerminals,
      expectedMachine: binding.on,
    });
    if (!validation.ok) {
      setActionErrorKey(validation.reasonKey);
      return;
    }
    if (mode === "focus" || tab === undefined || pane === undefined) {
      actions.show(validation.address);
      return;
    }
    actions.showBeside(validation.address, tab, pane);
  };

  const renderRoleView = (role: DashboardRole) => {
    switch (role) {
      case "todo":
        return (
          <TodoView
            todo={snapshot?.todo ?? null}
            filter={prefs.filter}
            follow={prefs.follow}
            completedExpanded={prefs.completedExpanded}
            onToggleCompleted={() => updatePrefs((prev) => ({ ...prev, completedExpanded: !prev.completedExpanded }))}
            scrollAnchor={prefs.scrollAnchors.todo}
            onScrollAnchor={(top) => handleScrollAnchor("todo", top)}
          />
        );
      case "collab":
        return (
          <CollabView
            collab={snapshot?.collab ?? null}
            filter={prefs.filter}
            follow={prefs.follow}
            scrollAnchor={prefs.scrollAnchors.collab}
            onScrollAnchor={(top) => handleScrollAnchor("collab", top)}
          />
        );
      case "workers":
        return (
          <WorkersView
            workers={snapshot?.workers ?? null}
            filter={prefs.filter}
            follow={prefs.follow}
            scrollAnchor={prefs.scrollAnchors.workers}
            onScrollAnchor={(top) => handleScrollAnchor("workers", top)}
          />
        );
      case "dag":
        return (
          <DagView
            dag={snapshot?.dag ?? null}
            filter={prefs.filter}
            follow={prefs.follow}
            scrollAnchor={prefs.scrollAnchors.dag}
            onScrollAnchor={(top) => handleScrollAnchor("dag", top)}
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
      data-follow={prefs.follow ? "on" : "off"}
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden bg-background p-2.5"
    >
      <DashboardToolbar
        heading={heading}
        streamPhase={streamPhase}
        sessionId={binding.sessionId}
        filter={prefs.filter}
        follow={prefs.follow}
        onFilterChange={handleFilterChange}
        onToggleFollow={handleToggleFollow}
        onFocusTerminal={() => handleTerminalAction("focus")}
        onOpenTerminal={() => handleTerminalAction("open")}
      />

      {snapshot?.bindingError !== undefined ? (
        <Notice tone="warning" title={t("error.binding", { detail: snapshot.bindingError })} />
      ) : null}

      {actionErrorKey !== null ? <Notice tone="error" title={t(actionErrorKey)} /> : null}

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
