import { Button, Notice } from "@doriface/ui";
import { useWorkspaceT } from "../i18n/catalogs/workspace.ts";
import { useAgentFocus } from "./use-agent-focus.ts";
import type { Layout } from "./use-layout.ts";

/**
 * Moves this device to a pane an agent asked to show (dt.workspace.focus), or, while the person is typing or clicking,
 * offers it here instead: "<agent> opened <name>" with Go, never taking the keyboard from them.
 */
export function AgentFocusNotice({ layout }: { readonly layout: Layout }) {
  const tWorkspace = useWorkspaceT();
  const { offer, go, dismiss } = useAgentFocus(layout);
  if (offer === null) return null;
  return (
    <div
      data-slot="agent-focus"
      className="pointer-events-none fixed inset-x-0 bottom-10 z-40 flex justify-center px-4"
    >
      <Notice
        className="pointer-events-auto w-full max-w-md shadow-lg"
        title={tWorkspace("agentFocusNotice.agentOpenedTerminal", {
          name: offer.by ?? tWorkspace("agentFocusNotice.unnamedAgent"),
          name2: offer.name,
        })}
        actions={
          <>
            <Button size="sm" variant="ghost" onClick={dismiss}>
              {tWorkspace("agentFocusNotice.notNow")}
            </Button>
            <Button size="sm" onClick={go}>
              {tWorkspace("agentFocusNotice.goToTerminal")}
            </Button>
          </>
        }
      />
    </div>
  );
}
