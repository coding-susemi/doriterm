import type { MeshUplink } from "@doriface/protocol";
import { Spinner, StatusBarItem } from "@doriface/ui";
import { CloudOff } from "lucide-react";
import { useWorkspaceT, workspaceT } from "../i18n/catalogs/workspace.ts";
import type { MeshRecovery } from "./mesh-recovery.ts";
import { formatAge } from "./model.ts";
import { RetryButton } from "./retry-button.tsx";

/**
 * The uplink to say in the bar, or null: only one that will not come back by itself (stopped, or a state this page
 * cannot read), which the app restarts and, failing that, the person must. A redialing uplink comes back on its own and
 * this page still reaches its host meanwhile, so it says nothing (#2033).
 */
export function useMeshOffline(uplink: MeshUplink | undefined): MeshUplink | null {
  if (uplink === undefined || uplink.state === "up" || uplink.state === "reconnecting") return null;
  return uplink;
}

export function meshOfflineDetail(uplink: MeshUplink, now: number): string {
  const why = uplink.reason === null ? "" : ` (${uplink.reason})`;
  const head = workspaceT("meshOfflineStatus.relayConnectionLost", {
    duration: formatAge(Date.parse(uplink.since), now),
    reason: why,
  });
  switch (uplink.state) {
    case "reconnecting":
      return workspaceT("meshOfflineStatus.relayReconnectInProgress", { head });
    case "stopped":
    case "unknown":
    case "up":
      return workspaceT("meshOfflineStatus.relayManualReconnectRequired", { head });
  }
}

/**
 * Takes Connected's place while this machine's host is out of the mesh (#2378): this page reaches the host, but no other
 * device does, so Connected would say a state the mesh does not share.
 */
export function MeshOfflineStatus({
  uplink,
  recovery,
}: {
  readonly uplink: MeshUplink;
  readonly recovery: MeshRecovery;
}) {
  const tWorkspace = useWorkspaceT();
  const failed =
    recovery.failure === null ? "" : tWorkspace("meshOfflineStatus.hostRestartFailed", { failure: recovery.failure });
  const detail = `${meshOfflineDetail(uplink, Date.now())}${failed}`;
  const restarting = recovery.step === "restarting";
  return (
    <span
      role="status"
      data-mesh-offline={uplink.state}
      data-mesh-recovery={recovery.step}
      className="flex min-w-0 items-center gap-2"
      title={detail}
    >
      <StatusBarItem icon={restarting ? <Spinner /> : <CloudOff aria-hidden />}>
        <span className="text-foreground">
          {restarting
            ? tWorkspace("meshOfflineStatus.meshOfflineHostRestarting")
            : tWorkspace("meshOfflineStatus.meshOffline")}
        </span>
      </StatusBarItem>
      {recovery.step === "retry" ? <RetryButton size="sm" onRetry={recovery.retry} /> : null}
    </span>
  );
}
