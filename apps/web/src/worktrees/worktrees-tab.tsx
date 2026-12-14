import type { HcConnection } from "@doriface/client";
import { LOCAL_MACHINE } from "@doriface/protocol/panels";
import { Badge, Button, cn, Dialog, EmptyState, IconButton, Input, Spinner } from "@doriface/ui";
import { FolderX, GitBranch, GitFork, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { InspectorContext, InspectorTabSpec } from "../inspector/inspector-registry.ts";
import { useMachinesContext } from "../workspace/use-machines.ts";
import { useSpaceSelection } from "../workspace/space-selection.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";
import { addWorktree, removeWorktree, useWorktrees } from "./use-worktrees.ts";
import { stateWords, worktreeRows, type WorktreeRow } from "./worktree-rows.ts";
import { panelsRuntimeT, usePanelsRuntimeT } from "../i18n/catalogs/panels-runtime.ts";

interface ListProps {
  readonly connection: HcConnection;
  readonly folder: string;
  readonly on: string | null;
}

const nameOf = (row: WorktreeRow): string => row.tree.branch ?? "detached";

function Row({
  row,
  onOpen,
  onRemove,
}: {
  readonly row: WorktreeRow;
  readonly onOpen: () => void;
  readonly onRemove: () => void;
}) {
  const t = usePanelsRuntimeT();
  const state = stateWords(row.state);
  return (
    <li className="group flex items-center gap-1 rounded-md pr-1 hover:bg-hover">
      <button
        type="button"
        aria-label={`${nameOf(row)}, ${row.path}${row.space === null ? "" : t("worktrees-tab.open")}${state === "" ? "" : `, ${state}`}`}
        aria-current={row.space === null ? undefined : "true"}
        onClick={onOpen}
        className={cn(
          "flex min-w-0 flex-1 flex-col gap-0.5 rounded-md px-2 py-1.5 text-left coarse:min-h-11",
          "outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
        )}
      >
        <span className="flex min-w-0 items-center gap-2 text-sm text-foreground">
          <GitBranch aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate">{nameOf(row)}</span>
          {row.tree.main ? <Badge>{t("worktrees-tab.main")}</Badge> : null}
          {row.space === null ? null : <Badge tone="done">{t("worktrees-tab.open-3")}</Badge>}
        </span>
        <span className="flex min-w-0 items-center gap-2 pl-6 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate [direction:rtl] text-left">
            <bdi>{row.path}</bdi>
          </span>
          <span className="shrink-0 tabular-nums" data-slot="worktree-state">
            {state}
          </span>
        </span>
      </button>
      {row.keep === null ? (
        <IconButton
          size="sm"
          variant="ghost"
          label={t("worktrees-tab.remove-name", { name: nameOf(row) })}
          icon={<Trash2 aria-hidden />}
          onClick={onRemove}
        />
      ) : null}
    </li>
  );
}

function NewWorktree({ onCreate }: { readonly onCreate: (branch: string) => Promise<string | null> }) {
  const t = usePanelsRuntimeT();
  const [branch, setBranch] = useState("");
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  return (
    <form
      aria-label={t("worktrees-tab.new-worktree")}
      className="flex flex-col gap-2 border-t border-border p-2"
      onSubmit={async (event) => {
        event.preventDefault();
        const name = branch.trim();
        if (name === "" || busy) return;
        setBusy(true);
        setRefusal(null);
        const reason = await onCreate(name);
        setBusy(false);
        setRefusal(reason);
        if (reason === null) setBranch("");
      }}
    >
      <div className="flex gap-2">
        <Input
          aria-label={t("worktrees-tab.branch-for-a-new-worktree")}
          placeholder={t("worktrees-tab.new-or-existing-branch")}
          value={branch}
          invalid={refusal !== null}
          onValueChange={setBranch}
        />
        <Button type="submit" loading={busy} disabled={branch.trim() === ""}>
          {t("worktrees-tab.create")}
        </Button>
      </div>
      {refusal === null ? null : (
        <p role="alert" className="text-xs text-destructive">
          {t("worktrees-tab.could-not-create-it")} {refusal}
        </p>
      )}
    </form>
  );
}

function RemoveDialog(props: {
  readonly row: WorktreeRow | null;
  readonly onClose: () => void;
  readonly onRemove: (row: WorktreeRow) => Promise<string | null>;
}) {
  const t = usePanelsRuntimeT();
  const { row, onClose, onRemove } = props;
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  useEffect(() => setRefusal(null), [row]);
  return (
    <Dialog
      open={row !== null}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      title={t("worktrees-tab.remove-worktree-name", { name: row === null ? "" : nameOf(row) })}
      description={
        row === null ? undefined : t("worktrees-tab.deletes-path-the-branch-and-its-commits-stay", { path: row.path })
      }
      actions={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t("worktrees-tab.cancel")}
          </Button>
          <Button
            variant="destructive"
            loading={busy}
            onClick={async () => {
              if (row === null) return;
              setBusy(true);
              const reason = await onRemove(row);
              setBusy(false);
              setRefusal(reason);
              if (reason === null) onClose();
            }}
          >
            {t("worktrees-tab.remove")}
          </Button>
        </>
      }
    >
      {refusal === null ? undefined : (
        <p role="alert" className="text-sm text-destructive">
          {t("worktrees-tab.git-refused")} {refusal}
        </p>
      )}
    </Dialog>
  );
}

function WorktreesList({ connection, folder, on }: ListProps) {
  const t = usePanelsRuntimeT();
  const { shown, states, reread } = useWorktrees(connection, folder, on);
  const { spaces, select } = useSpaceSelection();
  const machines = useMachinesContext();
  const [removing, setRemoving] = useState<WorktreeRow | null>(null);
  useEffect(() => {
    addEventListener("focus", reread);
    return () => removeEventListener("focus", reread);
  }, [reread]);
  if (shown === "reading") {
    return (
      <p role="status" className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
        <Spinner /> {t("worktrees-tab.reading-worktrees")}
      </p>
    );
  }
  if (shown.kind === "refused") {
    return (
      <EmptyState
        icon={<GitFork aria-hidden />}
        title={t("worktrees-tab.no-worktrees-here")}
        description={t("worktrees-tab.worktrees-lists-the-checkouts-of-this-folder-s", { reason: shown.reason })}
        actions={<Button onClick={reread}>{t("worktrees-tab.retry")}</Button>}
      />
    );
  }
  const rows = worktreeRows(shown.value, states, spaces, on);
  const openAt = (path: string) => machines.start({ cwd: path, ...(on === null ? {} : { on }) });
  return (
    <div data-slot="worktrees" className="flex min-h-0 flex-1 flex-col">
      <p className="flex items-center justify-between px-3 pt-2 pb-1 text-sm text-muted-foreground">
        <span>{t("worktrees-tab.checkouts")}</span>
        <span className="tabular-nums">{rows.length}</span>
      </p>
      <ul aria-label={t("worktrees-tab.worktrees")} className="flex flex-col px-1.5 pb-2">
        {rows.map((row) => (
          <Row
            key={row.tree.folder}
            row={row}
            onOpen={() => (row.space === null ? openAt(row.tree.folder) : select(row.space))}
            onRemove={() => setRemoving(row)}
          />
        ))}
      </ul>
      <NewWorktree
        onCreate={async (branch) => {
          const done = await addWorktree(connection, folder, branch, on);
          if (done.kind === "refused") return done.reason;
          trackFeatureUsed("worktree_create");
          reread();
          openAt(done.value);
          return null;
        }}
      />
      <RemoveDialog
        row={removing}
        onClose={() => setRemoving(null)}
        onRemove={async (row) => {
          const done = await removeWorktree(connection, folder, row.tree.folder, on);
          reread();
          return done.kind === "read" ? null : done.reason;
        }}
      />
    </div>
  );
}

function WorktreesTabBody({ context }: { readonly context: InspectorContext }) {
  const t = usePanelsRuntimeT();
  if (context.folder === null) {
    return (
      <EmptyState
        icon={<FolderX aria-hidden />}
        title={t("worktrees-tab.folder-not-known-yet")}
        description={t("worktrees-tab.worktrees-lists-the-checkouts-of-the-focused-terminal")}
      />
    );
  }
  const on = context.machine === LOCAL_MACHINE ? null : context.machine;
  return (
    <WorktreesList
      key={`${context.machine}:${context.folder}`}
      connection={context.connection}
      folder={context.folder}
      on={on}
    />
  );
}

/** The inspector's Worktrees tab (design: Git, Changes and Worktrees; #3209). */
export const WORKTREES_TAB: InspectorTabSpec = {
  id: "worktrees",
  label: panelsRuntimeT("worktrees-tab.worktrees"),
  render: (context) => <WorktreesTabBody context={context} />,
};
