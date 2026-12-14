import type { HcConnection } from "@doriface/client";
import type { FilesState } from "@doriface/protocol/panels";
import { EmptyState } from "@doriface/ui";
import { FolderX, Unplug } from "lucide-react";
import { useEffect } from "react";
import { useConnection } from "../connection/store.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";
import type { InspectorContext, InspectorTabSpec } from "../inspector/inspector-registry.ts";
import { resolveInspectorFiles } from "./files-state.ts";
import { FilesView } from "./files-view.tsx";
import { panelsRuntimeT, usePanelsRuntimeT } from "../i18n/catalogs/panels-runtime.ts";

interface FilesTabProps {
  readonly context: InspectorContext;
  readonly folder: string;
  readonly on: string | null;
  readonly saved: FilesState | undefined;
  readonly connection: HcConnection;
}

function FilesTab({ context, folder, on, saved, connection }: FilesTabProps) {
  useEffect(() => trackFeatureUsed("files_browse"), []);
  return (
    <FilesView
      connection={connection}
      folder={folder}
      on={on}
      saved={saved}
      save={(files) => void context.setState({ files })}
      openPanel={context.openPanel}
    />
  );
}

/** The tab reads through the live connection, or the last one while it redials; with none it says so, never empty. */
function FilesTabBody({ context }: { readonly context: InspectorContext }) {
  const t = usePanelsRuntimeT();
  const state = useConnection();
  const connection = state.phase === "open" ? state.connection : state.phase === "connecting" ? state.stale : null;
  const resolved = resolveInspectorFiles(context.folder, context.machine, context.state.files);
  if (connection === null) {
    return (
      <EmptyState
        icon={<Unplug aria-hidden />}
        title={t("files-tab.not-connected")}
        description={t("files-tab.files-lists-this-space-s-folder-once-doriterm")}
      />
    );
  }
  if (resolved.folder === null) {
    return (
      <EmptyState
        icon={<FolderX aria-hidden />}
        title={t("files-tab.folder-not-known-yet")}
        description={t("files-tab.files-shows-the-folder-of-the-focused-terminal")}
      />
    );
  }
  return (
    <FilesTab
      key={`${context.machine}:${context.space}`}
      context={context}
      folder={resolved.folder}
      on={resolved.on}
      saved={resolved.saved}
      connection={connection}
    />
  );
}

/** The inspector's Files tab (design, screen 1), registered by the shell that draws the column. */
export const FILES_TAB: InspectorTabSpec = {
  id: "files",
  label: panelsRuntimeT("files-tab.files"),
  render: (context) => <FilesTabBody context={context} />,
};
