import type { Locale } from "@doriface/i18n";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useId, type KeyboardEvent, type Ref } from "react";
import { cn } from "../lib/cn.ts";
import { uiT, useLocale, useUiT } from "../lib/i18n.ts";
import { IconButton } from "./icon-button.tsx";
import { fieldLabelClass } from "./input.tsx";

export interface FindBarProps {
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  /** The current match (0-based) and how many there are; null while the query is empty. */
  readonly result: { readonly current: number | null; readonly total: number } | null;
  readonly onNext: () => void;
  readonly onPrevious: () => void;
  /** Escape in the field, or the close button. */
  readonly onClose: () => void;
  readonly inputRef?: Ref<HTMLInputElement>;
  /** What is searched, read after "Find" by a screen reader; a terminal unless named. */
  readonly scope?: string;
  readonly className?: string;
}

/** How a match is drawn over terminal cells, the current one stronger; shared by the live terminal and mockups. */
export const FIND_MATCH_CLASS = "rounded-[2px] bg-status-working/30";
export const FIND_CURRENT_CLASS = "rounded-[2px] bg-status-working/65 outline outline-1 outline-status-working";

const resultText = (result: FindBarProps["result"], locale: Locale): string => {
  if (result === null) return "";
  if (result.total === 0) return uiT("findBar.noMatches", undefined, locale);
  return uiT("findBar.matchOf", { current: (result.current ?? 0) + 1, total: result.total }, locale);
};

/**
 * A find bar floated over a terminal (herdr-app's terminal.search): Enter and Shift+Enter step through the matches,
 * Escape closes it. The count is a polite live region, so a screen reader hears "3 of 12" or "No matches".
 */
export function FindBar({
  query,
  onQueryChange,
  result,
  onNext,
  onPrevious,
  onClose,
  inputRef,
  scope,
  className,
}: FindBarProps) {
  const locale = useLocale();
  const t = useUiT();
  const resolvedScope = scope ?? t("findBar.defaultScope");
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (event.shiftKey) onPrevious();
      else onNext();
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };
  const stepping = result !== null && result.total > 0;
  const id = useId();
  return (
    <div
      role="search"
      data-slot="find-bar"
      className={cn(
        "flex items-center gap-1 rounded-md border border-border bg-popover py-1 pr-1 pl-2 text-popover-foreground shadow-overlay",
        className,
      )}
    >
      <label htmlFor={id} className={cn("shrink-0", fieldLabelClass)}>
        {t("findBar.find")}
        <span className="sr-only">
          {" "}
          {t("findBar.in")} {resolvedScope}
        </span>
      </label>
      <input
        ref={inputRef}
        id={id}
        type="search"
        placeholder={t("findBar.placeholder")}
        spellCheck={false}
        autoComplete="off"
        value={query}
        onChange={(event) => onQueryChange(event.currentTarget.value)}
        onKeyDown={onKeyDown}
        className="h-(--control-sm) w-40 min-w-0 flex-1 bg-transparent px-1 text-sm text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
      />
      <span
        role="status"
        aria-live="polite"
        data-find-result
        className={cn(
          "shrink-0 px-1 text-xs whitespace-nowrap tabular-nums",
          result?.total === 0 ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {resultText(result, locale)}
      </span>
      <IconButton
        label={t("findBar.previous")}
        keys={["⇧", "⏎"]}
        icon={<ChevronUp aria-hidden />}
        disabled={!stepping}
        onClick={onPrevious}
      />
      <IconButton
        label={t("findBar.next")}
        keys={["⏎"]}
        icon={<ChevronDown aria-hidden />}
        disabled={!stepping}
        onClick={onNext}
      />
      <IconButton label={t("findBar.close")} keys={["Esc"]} icon={<X aria-hidden />} onClick={onClose} />
    </div>
  );
}
