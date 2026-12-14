import { getLocale, type Locale } from "@doriface/i18n";
import { flowsT } from "../i18n/catalogs/flows.ts";
import {
  type AnswerResult,
  type Answerer,
  type ApprovalMark,
  type ApprovalRecord,
  type PromptReply,
  replyClass,
  replyLabel,
  type Terminal,
  waitsOnApproval,
} from "@doriface/protocol";
import type { ApprovalBannerState } from "@doriface/ui";

export function answeredWhere(
  record: Pick<ApprovalRecord, "by" | "client">,
  self: Answerer,
  locale: Locale = getLocale(),
): string {
  return record.client === self.client
    ? flowsT("flows.approval.answeredHere", undefined, locale)
    : flowsT("flows.approval.answeredElsewhere", { by: record.by }, locale);
}

/** A record's answer in the agent's own words; a record of an older client says only Allow or Deny. */
export function recordLabel(record: Pick<ApprovalRecord, "answer" | "choice">, locale: Locale = getLocale()): string {
  return (
    record.choice ??
    (record.answer === "allow"
      ? flowsT("flows.approval.allowed", undefined, locale)
      : flowsT("flows.approval.denied", undefined, locale))
  );
}

export function stateAfterAnswer(
  result: AnswerResult,
  mark: Pick<ApprovalMark, "prompt">,
  choice: PromptReply,
  self: Answerer,
  locale: Locale = getLocale(),
): ApprovalBannerState {
  switch (result.kind) {
    case "sent":
      return {
        kind: "answered",
        label: replyLabel(mark.prompt, choice),
        declined: replyClass(mark.prompt, choice) === "deny",
        where: answeredWhere(self, self, locale),
      };
    case "stale":
      return { kind: "stale" };
    case "failed":
      return { kind: "failed", choice };
    case "unknown":
      return { kind: "unknown" };
    case "lost":
      return stateAfterLoss(result.record, self, locale);
  }
}

/** Another client holds the prompt: answered only once its record says the key was delivered. */
function stateAfterLoss(record: ApprovalRecord, self: Answerer, locale: Locale = getLocale()): ApprovalBannerState {
  switch (record.outcome) {
    case "sent":
      return answeredBy(record, self, locale);
    case "claimed":
      return {
        kind: "elsewhere",
        where:
          record.client === self.client
            ? flowsT("flows.approval.earlierAnswer", undefined, locale)
            : flowsT("flows.approval.answeringElsewhere", { by: record.by }, locale),
      };
    case "unknown":
      return { kind: "unknown" };
    case "stale":
    case "failed":
      return { kind: "stale" };
  }
}

/**
 * The banner once the agent moved past the prompt this client was showing: answered, with who answered it, when a client
 * recorded a delivered key; nothing otherwise (it was answered or cancelled in the terminal, which shows that itself; a
 * claim that never delivered a key is not an answer).
 */
export function stateAfterPrompt(
  record: ApprovalRecord | undefined,
  self: Answerer,
  locale: Locale = getLocale(),
): ApprovalBannerState | undefined {
  if (record?.outcome !== "sent") return undefined;
  return answeredBy(record, self, locale);
}

function answeredBy(record: ApprovalRecord, self: Answerer, locale: Locale = getLocale()): ApprovalBannerState {
  return {
    kind: "answered",
    label: recordLabel(record, locale),
    declined: record.answer === "deny",
    where: answeredWhere(record, self, locale),
  };
}

/**
 * The terminal still reports the prompt the banner shows: blocked on a permission or a question, at the same turn (each prompt comes
 * with a new one). Its `status_ms` is not compared here: hc's `status` event does not carry it, so a terminal the page
 * learned about from events never has one. `checkApproval` compares it against a fresh `terminal.get` before any key.
 */
export function showsPrompt(mark: Pick<ApprovalMark, "terminal" | "turn">, terminal: Terminal): boolean {
  return terminal.address === mark.terminal && waitsOnApproval(terminal) && (terminal.turn ?? 0) === mark.turn;
}
