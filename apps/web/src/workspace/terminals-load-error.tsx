import { Button, Notice } from "@doriface/ui";
import { useWorkspaceT } from "../i18n/catalogs/workspace.ts";

/**
 * The core's first terminal answer failed: the lists cannot be drawn, and saying they are loading or empty would both be
 * untrue (#819). Try again asks the core once more.
 */
export function TerminalsLoadError({ cause, onRetry }: { readonly cause: string; readonly onRetry: () => void }) {
  const tWorkspace = useWorkspaceT();
  return (
    <Notice
      tone="error"
      title={tWorkspace("terminalsLoadError.agentLoadFailed")}
      className="mx-2 my-3"
      actions={
        <Button size="sm" variant="secondary" onClick={onRetry}>
          {tWorkspace("retryButton.retry")}
        </Button>
      }
    >
      {tWorkspace("terminalsLoadError.hostMissingTerminals")}
      <details className="mt-2">
        <summary className="cursor-pointer text-xs select-none">
          {tWorkspace("terminalsLoadError.errorDetails")}
        </summary>
        <pre className="mt-1 max-h-40 overflow-auto rounded-md bg-raised p-2 font-mono text-xs break-all whitespace-pre-wrap text-foreground">
          {cause}
        </pre>
      </details>
    </Notice>
  );
}
