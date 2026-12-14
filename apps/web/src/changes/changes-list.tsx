import type { HcConnection } from "@doriface/client";
import type { ChangesFile, ChangesSummary } from "@doriface/protocol/panels";
import { Button, cn, EmptyState, Input, ROW_FEEL, Spinner } from "@doriface/ui";
import { FileText, FileWarning } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { CHANGES_COMMITTED } from "./changes-kind.ts";
import { commitAll, readChanges, type GitRead } from "./read-changes.ts";
import { panelsRuntimeT, usePanelsRuntimeT } from "../i18n/catalogs/panels-runtime.ts";

type Shown = GitRead<ChangesSummary> | "reading";

export function useChanges(connection: HcConnection, folder: string, on: string | null) {
  const [shown, setShown] = useState<Shown>("reading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setShown("reading");
    readChanges(connection, folder, on).then(
      (read) => current && setShown(read),
      (error: unknown) =>
        current && setShown({ kind: "refused", reason: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      current = false;
    };
  }, [connection, folder, on, attempt]);
  const reread = useCallback(() => setAttempt((n) => n + 1), []);
  return { shown, reread };
}

const where = (changes: ChangesSummary): string => {
  const parts = [changes.branch];
  if (changes.ahead > 0) parts.push(panelsRuntimeT("changes.ahead", { count: changes.ahead }));
  if (changes.behind > 0) parts.push(panelsRuntimeT("changes.behind", { count: changes.behind }));
  return parts.join(" \u00b7 ");
};

const filesLabel = (count: number): string =>
  count === 1
    ? panelsRuntimeT("changes-list.file-count-one", { count })
    : panelsRuntimeT("changes-list.file-count-many", { count });

function Counts({ file }: { readonly file: ChangesFile }) {
  const t = usePanelsRuntimeT();
  if (file.status === "?" || file.status === "A")
    return <span className="shrink-0 text-xs text-brand">{t("changes-list.new")}</span>;
  if (file.status === "D")
    return <span className="shrink-0 text-xs text-muted-foreground">{t("changes-list.deleted")}</span>;
  return (
    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
      +{file.added} {"\u2212"}
      {file.removed}
    </span>
  );
}

/** LEAD-approved copy; the grant check behind it lives in hc (R5). */
const AGENT_GRANT_COPY = "changes-list.agents-can-t-commit-switch-branches-discard-changes";

/** The core says in its hello whether it checks git grants; without them the panel says so instead of implying it. */
function GrantNote({ connection }: { readonly connection: HcConnection }) {
  const t = usePanelsRuntimeT();
  return (
    <div className="flex flex-col gap-1 px-1 text-xs text-muted-foreground">
      <p>{t(AGENT_GRANT_COPY)}</p>
      {connection.features.has("git") ? null : (
        <p data-slot="needs-newer-core">
          <span className="font-medium text-foreground">{t("changes-list.needs-a-newer-core")}</span>{" "}
          {t("changes-list.live-changes-and-agent-permission-checks-need-herdr")}
        </p>
      )}
    </div>
  );
}

function CommitBox(props: {
  readonly connection: HcConnection;
  readonly count: number;
  readonly phone: boolean;
  readonly draft: string;
  readonly onDraft: (draft: string) => void;
  readonly onCommit: (message: string) => Promise<GitRead<null>>;
}) {
  const t = usePanelsRuntimeT();
  const { connection, count, phone, draft, onDraft, onCommit } = props;
  const [message, setTyped] = useState(draft);
  useEffect(() => setTyped(draft), [draft]);
  const setMessage = (next: string) => {
    setTyped(next);
    onDraft(next);
  };
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setRefusal(null);
    const done = await onCommit(message.trim()).catch((error: unknown) => ({
      kind: "refused" as const,
      reason: error instanceof Error ? error.message : String(error),
    }));
    setBusy(false);
    if (done.kind === "read") setMessage("");
    else setRefusal(done.reason);
  };
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (message.trim() !== "" && !busy) void submit();
      }}
    >
      <Input
        aria-label={t("changes-list.commit-message")}
        placeholder={t("changes-list.describe-this-change")}
        value={message}
        invalid={refusal !== null}
        onValueChange={setMessage}
        {...(phone ? { className: "h-12 text-base" } : {})}
      />
      {refusal === null ? null : (
        <p role="alert" className="text-xs text-destructive">
          {t("changes-list.commit-failed")} {refusal}
        </p>
      )}
      <Button
        type="submit"
        variant="primary"
        size={phone ? "lg" : "md"}
        loading={busy}
        disabled={message.trim() === ""}
        className={cn("w-full", phone && "h-12")}
      >
        {panelsRuntimeT("changes-list.commit-files", { files: filesLabel(count) })}
      </Button>
      <GrantNote connection={connection} />
    </form>
  );
}

/**
 * A folder's uncommitted changes on its machine with one box to commit them all (design screens 2 and 10). Committing
 * is a person's action here; agents use the SDK, where hc checks the space's grant.
 */
export function ChangesList(props: {
  readonly connection: HcConnection;
  readonly folder: string;
  readonly on: string | null;
  readonly selected: string | null;
  readonly onSelect: (path: string) => void;
  readonly phone?: boolean;
  readonly diffOf?: (path: string) => ReactNode;
  readonly draft: string;
  readonly onDraft: (draft: string) => void;
}) {
  const t = usePanelsRuntimeT();
  const { connection, folder, on, selected, onSelect, phone = false, diffOf, draft, onDraft } = props;
  const { shown, reread } = useChanges(connection, folder, on);
  if (shown === "reading") {
    return (
      <p role="status" className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
        <Spinner /> {t("changes-list.reading-changes")}
      </p>
    );
  }
  if (shown.kind === "refused") {
    return (
      <EmptyState
        icon={<FileWarning aria-hidden />}
        title={t("changes-list.can-t-read-changes")}
        description={shown.reason}
        actions={<Button onClick={reread}>{t("changes-list.retry")}</Button>}
      />
    );
  }
  const changes = shown.value;
  if (changes.files.length === 0) {
    return (
      <div data-slot="changes" className="flex flex-col gap-1 p-3">
        <p className="text-sm text-muted-foreground">{where(changes)}</p>
        <p className="text-sm text-foreground">{panelsRuntimeT("changes-list.clean", { branch: changes.branch })}</p>
      </div>
    );
  }
  return (
    <div data-slot="changes" className={cn("flex min-h-0 flex-col", phone ? "gap-4" : "gap-3 p-2")}>
      <p
        className={cn(
          "flex items-center justify-between px-2 text-muted-foreground",
          phone ? "text-sm" : "pt-1 text-sm",
        )}
      >
        <span>
          {phone
            ? [
                changes.branch,
                filesLabel(changes.files.length),
                ...(changes.ahead > 0 ? [panelsRuntimeT("changes.ahead", { count: changes.ahead })] : []),
                ...(changes.behind > 0 ? [panelsRuntimeT("changes.behind", { count: changes.behind })] : []),
              ].join(" · ")
            : where(changes)}
        </span>
        {phone ? null : <span className="tabular-nums">{filesLabel(changes.files.length)}</span>}
      </p>
      <ul aria-label={t("changes-list.changed-files")} className="flex flex-col">
        {changes.files.map((file) => (
          <li key={file.path} className="flex flex-col gap-2">
            <button
              type="button"
              aria-current={file.path === selected ? "true" : undefined}
              onClick={() => onSelect(file.path)}
              className={cn(
                "flex h-(--row) items-center gap-2 rounded-md px-2 text-left text-sm text-foreground hover:bg-hover aria-current:bg-selected",
                ROW_FEEL,
                "outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
                phone && "h-12 px-3 text-base",
              )}
            >
              <FileText aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate [direction:rtl] text-left">
                <bdi>{file.path}</bdi>
              </span>
              <Counts file={file} />
            </button>
            {file.path === selected && diffOf !== undefined ? diffOf(file.path) : null}
          </li>
        ))}
      </ul>
      <CommitBox
        connection={connection}
        count={changes.files.length}
        phone={phone}
        draft={draft}
        onDraft={onDraft}
        onCommit={async (message) => {
          const done = await commitAll(connection, folder, message, on);
          if (done.kind === "read") {
            reread();
            window.dispatchEvent(new Event(CHANGES_COMMITTED));
          }
          return done;
        }}
      />
    </div>
  );
}
