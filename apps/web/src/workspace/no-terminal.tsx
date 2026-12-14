import { Button, EmptyState } from "@doriface/ui";
import { SquareTerminal } from "lucide-react";
import { useWorkspaceT } from "../i18n/catalogs/workspace.ts";

export function NoTerminal({ onNew }: { readonly onNew: () => void }) {
  const tWorkspace = useWorkspaceT();
  return (
    <EmptyState
      className="flex-1"
      icon={<SquareTerminal aria-hidden />}
      title={tWorkspace("noTerminal.noTerminalOpen")}
      description={tWorkspace("noTerminal.terminalStartGuidance")}
      actions={
        <Button variant="primary" onClick={onNew}>
          {tWorkspace("noTerminal.newTerminal")}
        </Button>
      }
    />
  );
}
