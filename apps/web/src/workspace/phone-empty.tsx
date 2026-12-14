import { Button, EmptyState } from "@doriface/ui";
import { SquareTerminal } from "lucide-react";
import { useWorkspaceT } from "../i18n/catalogs/workspace.ts";

export interface PhoneEmptyProps {
  readonly host: string;
  readonly onNew: () => void;
  readonly onConnect: () => void;
}

/** The phone's list with no terminal: what is missing and the two ways forward. */
export function PhoneEmpty({ host, onNew, onConnect }: PhoneEmptyProps) {
  const tWorkspace = useWorkspaceT();
  return (
    <EmptyState
      icon={<SquareTerminal aria-hidden />}
      title={tWorkspace("phoneEmpty.noTerminalsYet")}
      description={tWorkspace("phoneEmpty.terminalEmptyInstructions", { host })}
      actions={
        <>
          <Button variant="primary" onClick={onNew}>
            {tWorkspace("noTerminal.newTerminal")}
          </Button>
          <Button onClick={onConnect}>{tWorkspace("connectDeviceDialog.connectDevice")}</Button>
        </>
      }
    />
  );
}
