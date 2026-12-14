import type { Locale } from "@doriface/i18n";
import { Link2Off, Pin } from "lucide-react";
import { uiT, useUiT } from "../lib/i18n.ts";
import { isBrandMark } from "./agent-marks.ts";

/** What the ownerless mark says, as its label and its tooltip. */
export const OWNERLESS_LABEL = "Ownerless: the agent that started it has ended";

export function ownerlessLabel(locale?: Locale): string {
  return uiT("agent.ownerless", undefined, locale);
}

/** The todo progress in words, for the label and the tooltip. */
export const todoLabel = (todo: { readonly done: number; readonly total: number }, locale?: Locale): string =>
  uiT("agent.todoProgress", { done: todo.done, total: todo.total }, locale);

/** The mark drawn for what the agent runs: a named product's only; a generic agent, shell or program draws none (#2864). */
export const brandKindOf = (kind: string | undefined): string | undefined =>
  kind !== undefined && isBrandMark(kind) ? kind : undefined;

/** "3/5": how far the agent's own todo list has got, named in words for assistive tech. */
export function TodoProgress({ todo }: { readonly todo: { readonly done: number; readonly total: number } }) {
  const t = useUiT();
  const label = t("agent.todoProgress", { done: todo.done, total: todo.total });
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-numeric
      data-row-meta
      data-todo
      className="shrink-0 text-xs text-muted-foreground tabular-nums"
    >
      {`${todo.done}/${todo.total}`}
    </span>
  );
}

/** The unlinked-chain mark of an agent whose parent ended and that runs on with no owner (#2990). */
export function OwnerlessMark() {
  const t = useUiT();
  const label = t("agent.ownerless");
  return (
    <span title={label} data-row-meta data-ownerless className="flex shrink-0">
      <Link2Off role="img" aria-label={label} className="size-3.5 text-muted-foreground" />
    </span>
  );
}

/** A pinned agent's pin: the same 14 px as the Unpin action that takes its place on hover, so it never jumps (#1562). */
export function PinnedMark() {
  const t = useUiT();
  return (
    <Pin role="img" aria-label={t("agent.pinned")} data-row-meta className="size-3.5 shrink-0 text-muted-foreground" />
  );
}
