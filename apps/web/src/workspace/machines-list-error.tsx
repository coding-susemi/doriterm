import { Notice, TechnicalDetails } from "@doriface/ui";
import { useWorkspaceT } from "../i18n/catalogs/workspace.ts";

/**
 * machine.list failed while this device's link to the host is up: plain words first, the host's own answer behind
 * Details (#545, #3439). While the link itself is down the connection notice says so, and this is not shown.
 */
export function MachinesListError({ cause, className }: { readonly cause: string; readonly className?: string }) {
  const tWorkspace = useWorkspaceT();
  return (
    <Notice
      tone="error"
      title={tWorkspace("machinesListError.deviceListLoadFailed")}
      {...(className === undefined ? {} : { className })}
    >
      {tWorkspace("machinesListError.deviceListRetryGuidance")}
      <TechnicalDetails details={cause} label={tWorkspace("machinesListError.deviceListAriaLabel")} className="mt-2" />
    </Notice>
  );
}
