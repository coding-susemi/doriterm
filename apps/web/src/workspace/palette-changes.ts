import type { HcConnection } from "@doriface/client";
import type { ChangesFile } from "@doriface/protocol/panels";
import type { Command } from "@doriface/ui";
import { useEffect, useState } from "react";
import { workspaceT } from "../i18n/catalogs/workspace.ts";
import { readChanges } from "../changes/read-changes.ts";
import type { FileRoot } from "./palette-files.ts";

const CHANGE = "change:";

/** The active space's changed files, read once each time the palette opens for them; null until read, or when git refused. */
export function useSpaceChanges(
  connection: HcConnection,
  root: FileRoot | null,
  wanted: boolean,
): readonly ChangesFile[] | null {
  const [files, setFiles] = useState<readonly ChangesFile[] | null>(null);
  const machine = root?.machine ?? null;
  const dir = root?.dir;
  useEffect(() => {
    if (!wanted || dir === undefined || dir === "") return;
    let live = true;
    readChanges(connection, dir, machine).then(
      (read) => live && setFiles(read.kind === "read" ? read.value.files : null),
      () => live && setFiles(null),
    );
    return () => {
      live = false;
    };
  }, [connection, machine, dir, wanted]);
  return files;
}

/** The Changes group: one row per changed file, saying how it changed; one disabled row when there is nothing to show. */
export function changesGroup(files: readonly ChangesFile[] | null): readonly Command[] {
  if (files === null || files.length === 0)
    return [
      {
        id: `${CHANGE}none`,
        label:
          files === null
            ? workspaceT("paletteChanges.loadingWorkspaceChanges")
            : workspaceT("paletteChanges.noChangedFiles"),
        group: workspaceT("palette.groupChanges"),
        disabled: true,
      },
    ];
  return files.map((file) => ({
    id: `${CHANGE}${file.path}`,
    label: file.path,
    group: workspaceT("palette.groupChanges"),
    hint: `+${file.added} −${file.removed}`,
  }));
}

/** The changed file a Changes row opens, from the space's folder; null for any other row. */
export const changeOfRow = (id: string): string | null =>
  id.startsWith(CHANGE) && id !== `${CHANGE}none` ? id.slice(CHANGE.length) : null;
