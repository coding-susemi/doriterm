import { Button, Dialog } from "@doriface/ui";
import type { PendingPaste } from "./use-behaviors.ts";
import { usePanelsRuntimeT } from "../i18n/catalogs/panels-runtime.ts";

export interface PasteDialogProps {
  readonly paste: PendingPaste | null;
  readonly onPaste: (text: string) => void;
  readonly onCancel: () => void;
}

/** clipboard-paste-protection: several lines without bracketed paste would run as commands. */
export function PasteDialog({ paste, onPaste, onCancel }: PasteDialogProps) {
  const t = usePanelsRuntimeT();
  const lines = paste === null ? 0 : paste.text.split(/\r?\n/).length;
  return (
    <Dialog
      open={paste !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title={t("paste-dialog.paste-lines-lines", { lines })}
      description={t("paste-dialog.the-program-is-not-in-bracketed-paste-mode")}
      actions={
        <>
          <Button variant="ghost" onClick={onCancel}>
            {t("paste-dialog.cancel")}
          </Button>
          <Button variant="primary" onClick={() => paste !== null && onPaste(paste.text)}>
            {t("paste-dialog.paste")}
          </Button>
        </>
      }
    >
      <pre className="max-h-40 overflow-auto rounded-md bg-raised p-2 font-mono text-xs text-foreground">
        {paste?.text}
      </pre>
    </Dialog>
  );
}
