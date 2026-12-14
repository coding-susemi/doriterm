import { QuietBusy } from "../terminal/quiet-busy.tsx";
import { useWorkspaceT, workspaceT } from "../i18n/catalogs/workspace.ts";

/** The phone's list until the core's first answer: a status that says what it waits for, never an empty one. */
export function PhoneListLoading() {
  const tWorkspace = useWorkspaceT();
  return (
    <QuietBusy
      label={tWorkspace("phoneLoading.loadingAgents")}
      text={workspaceT("phoneLoading.loadingMessage")}
      className="h-full"
    />
  );
}
