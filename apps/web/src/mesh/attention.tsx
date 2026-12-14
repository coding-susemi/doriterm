import type { Locale } from "@doriface/i18n";
import { devicesKeysT, useDevicesKeysT } from "../i18n/catalogs/devices-keys.ts";
import type { MeshPendingJoin, MeshRemovedStatus, MeshStatus, MeshStuckReason } from "@doriface/protocol";
import { Button, Fingerprint, Notice, SettingRow, cn, useLocale } from "@doriface/ui";
import { rowValueClass } from "../settings/settings-layout.tsx";
import { meshDuration } from "./duration.ts";
import { type Disagreement, type PendingAnswer, approvalConsequence, pendingAnswer } from "./groups.ts";
import { logFullText } from "./log-capacity.ts";
import { LogFillingBanner } from "./log-filling.tsx";
import { Command, type NameOf } from "./mesh-rows.tsx";
import type { Answered } from "./mesh-reader.ts";
import type { Verdict } from "./use-mesh.ts";
import { useJoinAnswer } from "./use-join-answer.ts";

/** What an owner runs on an affected machine to found a fresh mesh after a fail-closed removal (design section 3.7). */
export const REFOUND_COMMAND = "doriface-host mesh leave && doriface-host mesh pair";

export interface ExpiredJoinRowProps {
  readonly join: MeshPendingJoin;
  readonly holder: string;
  readonly now: number;
}

/** A join whose offer ended: it takes no answer, so the row has none to give. */
export function ExpiredJoinRow({ join, holder, now }: ExpiredJoinRowProps) {
  const t = useDevicesKeysT();
  return (
    <SettingRow
      title={t("mesh.askedJoin", { name: join.name })}
      description={t("mesh.ended", { holder, age: meshDuration(t, Date.parse(join.expiresAt), now) })}
      control={
        <span data-row-value className={rowValueClass} data-mesh-answer="expired">
          {t("mesh.expired")}
        </span>
      }
    />
  );
}

export interface PendingRowProps {
  readonly join: MeshPendingJoin;
  /** The machine that holds the join, whose approval document answers it. */
  readonly holder: string;
  readonly now: number;
  /** The holder's answer document, when it names this join. */
  readonly answered: Answered | undefined;
  readonly onAnswer: (verdict: Verdict) => Promise<void>;
}

/** What a join that takes no answer says: the host's word on the last one, never more than the host said (#2936). */
export function settledText(
  state: Exclude<PendingAnswer, "open" | "expired">,
  name: string,
  holder: string,
  locale?: Locale,
): string {
  switch (state) {
    case "sending":
      return devicesKeysT("mesh.sending", { holder }, locale);
    case "approve":
      return devicesKeysT("mesh.waiting", { name }, locale);
    case "deny":
      return devicesKeysT("mesh.codesDenied", undefined, locale);
    case "gone":
      return devicesKeysT("mesh.joinGone", { holder }, locale);
  }
}

/** The holder's reason for refusing the last answer to this join, when it refused one. */
export const refusalText = (
  join: MeshPendingJoin,
  holder: string,
  answered: Answered | undefined,
  locale?: Locale,
): string | undefined =>
  answered?.nonce === join.nonce && answered.outcome.kind === "refused"
    ? devicesKeysT("mesh.refusedAnswer", { holder, reason: answered.outcome.reason }, locale)
    : undefined;

/** What a join asks to be, as the row's title names it. */
const JOIN_KINDS = {
  client: "mesh.kind.client",
  machine: "mesh.kind.machine",
  agent: "mesh.kind.agent",
} as const satisfies Record<MeshPendingJoin["kind"], string>;

export function PendingRow({ join, holder, now, answered, onAnswer }: PendingRowProps) {
  const t = useDevicesKeysT();
  const locale = useLocale();
  const { busy, failure, send } = useJoinAnswer(onAnswer);
  const left = Date.parse(join.expiresAt) - now;
  const state = pendingAnswer(join, now, answered);
  const shownFailure = failure ?? refusalText(join, holder, answered, locale);
  const consequence = approvalConsequence(join.kind, join.name, locale);
  // The offer can end while the row is up, before the groups move it.
  if (state === "expired") return <ExpiredJoinRow join={join} holder={holder} now={now} />;
  return (
    <SettingRow
      title={t("mesh.approveJoin", { name: join.name, kind: t(JOIN_KINDS[join.kind]) })}
      description={
        <>
          <span className="block">{t("mesh.openOffer", { holder, age: meshDuration(t, 0, left) })}</span>
          {join.code === undefined ? (
            <span className="block">{t("mesh.compareCode")}</span>
          ) : (
            <>
              <span aria-label={t("mesh.code")} className="my-3 block font-mono text-2xl tracking-widest tabular-nums">
                {join.code}
              </span>
              <span className="block">{t("mesh.compareSafely")}</span>
            </>
          )}
          <details className="mt-2">
            <summary>{t("mesh.details")}</summary>
            <Fingerprint label={t("mesh.joinKey", { name: join.name })} value={join.fingerprint.replaceAll(" ", "")} />
          </details>
          {shownFailure === undefined ? null : (
            <span className="mt-1 block text-status-blocked-text">{shownFailure}</span>
          )}
          {consequence === undefined ? null : <span className="mt-1 block">{consequence}</span>}
        </>
      }
      control={
        state === "open" ? (
          <div className="flex gap-2" data-mesh-answer={state}>
            <Button
              data-mesh-verdict="deny"
              loading={busy === "deny"}
              disabled={busy !== undefined}
              onClick={() => send("deny")}
            >
              {t("mesh.codesDiffer")}
            </Button>
            <Button
              variant="primary"
              data-mesh-verdict="approve"
              loading={busy === "approve"}
              disabled={busy !== undefined || join.code === undefined}
              onClick={() => send("approve")}
            >
              {t("mesh.approve")}
            </Button>
          </div>
        ) : (
          // As tall as the buttons it replaces, so the rows below stay where they were.
          <span
            data-row-value
            className={cn("inline-flex min-h-(--control) items-center", rowValueClass)}
            data-mesh-answer={state}
          >
            {settledText(state, join.name, holder, locale)}
          </span>
        )
      }
    />
  );
}

export function RemovedRows({ removal }: { readonly removal: MeshRemovedStatus }) {
  const t = useDevicesKeysT();
  const who = removal.members.map((entry) => entry.name).join(", ");
  return (
    <>
      {removal.members.map((entry) => (
        <SettingRow
          key={entry.hostId}
          inline
          title={entry.name}
          description={t("mesh.removed", { name: removal.revokedKey.name })}
          control={null}
        />
      ))}
      <SettingRow
        title={t("mesh.refound")}
        description={
          <>
            <span className="block text-pretty">{t("mesh.failedClosed", { name: removal.revokedKey.name, who })}</span>
            <Command command={REFOUND_COMMAND} label={t("mesh.copyRefound")} />
          </>
        }
        control={null}
      />
    </>
  );
}

const dayOf = (iso: string, locale?: Locale): string =>
  new Date(iso).toLocaleDateString(locale === "ko" ? "ko-KR" : undefined, { month: "short", day: "numeric" });

function stuckText(reason: MeshStuckReason, nameOf: NameOf, locale: Locale): string {
  const t = (key: Parameters<typeof devicesKeysT>[0], params?: Parameters<typeof devicesKeysT>[1]) =>
    devicesKeysT(key, params, locale);
  switch (reason.kind) {
    case "name_taken":
      return t("mesh.nameTaken", { name: reason.name, member: nameOf(reason.member) });
    case "invalid_name":
      return t("mesh.invalidName", { name: reason.name, reason: reason.message });
    case "copied_core":
      return t("mesh.copiedCore", { member: nameOf(reason.member) });
    case "line_idle":
      return t("mesh.idleLine", { member: nameOf(reason.member) });
    case "possibly_revoked":
      return t("mesh.possiblyRevoked");
    case "read_only":
      return t(reason.by.length === 0 ? "mesh.readOnly" : "mesh.readOnlyBy", {
        names: reason.by.map(nameOf).join(", "),
        date: dayOf(reason.until, locale),
      });
    case "removed_undecidable":
      return t("mesh.removedUndecidable");
    case "log_full":
      return logFullText(reason.records, locale);
    case "counter_behind":
      return t("mesh.counterBehind", { file: reason.file, mesh: reason.mesh });
    case "unknown":
      return t("mesh.unknownReason");
  }
}

export interface BannersProps {
  readonly status: MeshStatus;
  readonly disagreement: Disagreement | undefined;
  readonly nameOf: NameOf;
}

/** The status document is advisory: a disagreement with what this device sees comes first, then problems, then news. */
export function MeshBanners({ status, disagreement, nameOf }: BannersProps) {
  const t = useDevicesKeysT();
  const locale = useLocale();
  return (
    <>
      {disagreement === undefined ? null : (
        <div data-mesh-banner="disagreement">
          <Notice tone="warning" title={t("mesh.disagreement")}>
            {disagreement.otherHost ? t("mesh.otherHost") : ""}
            {disagreement.names.length === 0 ? "" : t("mesh.listDiffers", { names: disagreement.names.join(", ") })}
            {t("mesh.trustList")}
          </Notice>
        </div>
      )}
      {status.stuck.length === 0 ? null : (
        <div data-mesh-banner="stuck">
          <Notice tone="error" title={t("mesh.syncStuck")}>
            {status.stuck.map((reason) => (
              <span key={`${reason.kind}-${"member" in reason ? reason.member : ""}`} className="block">
                {stuckText(reason, nameOf, locale)}
              </span>
            ))}
          </Notice>
        </div>
      )}
      <LogFillingBanner status={status} />
      {status.budget.halvedUntil === null ? null : (
        <div data-mesh-banner="rate-limit">
          <Notice tone="warning" title={t("mesh.relayLimited")}>
            {t("mesh.addressShared")}
          </Notice>
        </div>
      )}
      {status.notices.map((notice) => (
        <div key={notice.hostId} data-mesh-banner="notice" data-mesh-notice={notice.hostId}>
          <Notice tone="info" title={t("mesh.joined", { name: notice.name })}>
            {t("mesh.admitted", { name: nameOf(notice.admittedBy), date: dayOf(notice.seenAt, locale) })}
            <span className="font-mono tabular-nums">{notice.fingerprint}</span>.
          </Notice>
        </div>
      ))}
    </>
  );
}
