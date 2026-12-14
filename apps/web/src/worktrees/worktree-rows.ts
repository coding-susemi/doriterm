import type { Worktree, WorktreeList, WorktreeState } from "@doriface/protocol";
import { panelsRuntimeT } from "../i18n/catalogs/panels-runtime.ts";

/** A space as the tab matches it to a checkout: its key, its machine (none for this one) and its folder. */
export interface ShownSpace {
  readonly id: string;
  readonly machine?: string;
  readonly dir: string;
}

export interface WorktreeRow {
  readonly tree: Worktree;
  /** The folder as the person reads it, `~/` for the machine's home. */
  readonly path: string;
  /** Undefined while it is read; null when it could not be. */
  readonly state: WorktreeState | null | undefined;
  readonly space: string | null;
  /** Why Remove is not offered, or null when it is. */
  readonly keep: string | null;
}

const inside = (dir: string, folder: string): boolean => dir === folder || dir.startsWith(`${folder}/`);

const expanded = (path: string, home: string): string =>
  home !== "" && (path === "~" || path.startsWith("~/")) ? `${home}${path.slice(1)}` : path;

export const tildePath = (path: string, home: string): string =>
  home !== "" && inside(path, home) ? `~${path.slice(home.length)}` : path;

/**
 * The space showing a checkout, as herdr-app's worktree mod finds it: on the same machine, its folder inside the
 * checkout and inside no deeper one listed (a worktree kept under the main checkout's folder is its own).
 */
function spaceShowing(
  tree: Worktree,
  list: WorktreeList,
  spaces: readonly ShownSpace[],
  on: string | null,
): string | null {
  const found = spaces.find((space) => {
    if ((space.machine ?? null) !== on || space.dir === "") return false;
    const dir = expanded(space.dir, list.home).replace(/\/+$/, "");
    if (!inside(dir, tree.folder)) return false;
    return !list.trees.some(
      (other) =>
        other.folder.length > tree.folder.length && inside(other.folder, tree.folder) && inside(dir, other.folder),
    );
  });
  return found?.id ?? null;
}

function keepReason(tree: Worktree, state: WorktreeState | null | undefined, space: string | null): string | null {
  if (tree.main) return panelsRuntimeT("worktree-rows.the-main-checkout");
  if (tree.locked) return panelsRuntimeT("worktree-rows.locked");
  if (space !== null) return panelsRuntimeT("worktree-rows.open-in-a-space");
  if (state === undefined) return panelsRuntimeT("worktree-rows.still-reading");
  if (state === null) return panelsRuntimeT("worktree-rows.its-folder-is-gone");
  return state.changed > 0 ? panelsRuntimeT("worktree-rows.has-changes") : null;
}

/** The tab's rows: every checkout in git's order (main first), with its state, its space and whether it can go. */
export function worktreeRows(
  list: WorktreeList,
  states: readonly (WorktreeState | null)[] | undefined,
  spaces: readonly ShownSpace[],
  on: string | null,
): readonly WorktreeRow[] {
  return list.trees.map((tree, at) => {
    const state = tree.prunable ? null : states === undefined ? undefined : (states[at] ?? null);
    const space = spaceShowing(tree, list, spaces, on);
    return { tree, path: tildePath(tree.folder, list.home), state, space, keep: keepReason(tree, state, space) };
  });
}

/** "Clean", "3 changed", with "2 ahead, 1 behind" of its upstream when it has commits either way. */
export function stateWords(state: WorktreeState | null | undefined): string {
  if (state === undefined) return "";
  if (state === null) return panelsRuntimeT("worktree-rows.missing");
  const parts = [
    state.changed === 0
      ? panelsRuntimeT("worktree-rows.clean")
      : panelsRuntimeT("worktree-rows.count-changed", { count: state.changed }),
  ];
  if ((state.ahead ?? 0) > 0) parts.push(panelsRuntimeT("changes.ahead", { count: state.ahead ?? 0 }));
  if ((state.behind ?? 0) > 0) parts.push(panelsRuntimeT("changes.behind", { count: state.behind ?? 0 }));
  return parts.join(" \u00b7 ");
}
