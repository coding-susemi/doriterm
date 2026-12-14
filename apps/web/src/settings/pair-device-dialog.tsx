import { settingsExtraT, useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import { Button, Dialog, Field, Fingerprint, Input, Notice, QrCode } from "@doriface/ui";
import { useEffect, useMemo, useState } from "react";
import { desktopPairOffer, type DesktopPairAnswer, type PairOfferRequest } from "../desktop/pair-bridge.ts";
import { qrModules } from "../pair/qr.ts";
import { useNow } from "../workspace/use-now.ts";
import {
  expiryLine,
  linkOpens,
  offerCode,
  pairDeviceView,
  qrLink,
  slotNote,
  type PairDeviceView,
} from "./pair-device.ts";

/** How often the dialog asks the host what stands while an offer is live. */
const POLL_MS = 1_000;

export interface PairDeviceDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The shell's pairing offer; undefined asks the desktop bridge, null means this build has none. */
  readonly pair?: ((request: PairOfferRequest) => Promise<DesktopPairAnswer>) | null;
}

/**
 * Offers this computer to another device: the host's code, QR code, link, fingerprint and expiry, then the device that
 * used it. Every answer comes from the shell, which asks the running doriface-host over its token-guarded loopback.
 */
export function PairDeviceDialog({ open, onClose, pair }: PairDeviceDialogProps) {
  const st = useSettingsExtraT();
  const ask = useMemo(() => (pair === undefined ? desktopPairOffer() : pair), [pair]);
  const [answer, setAnswer] = useState<DesktopPairAnswer | null>(null);
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  // Only a live offer reads the clock (its expiry), so a closed dialog runs no timer (R3 C5).
  const now = useNow(POLL_MS, open && answer?.state === "pending");
  const view: PairDeviceView =
    ask === null
      ? { kind: "unavailable", reason: st("pair-device-dialog.this-build-has-no-way-to-ask") }
      : pairDeviceView(answer, now);
  const scanned = view.kind === "offer" ? qrLink(view.offer) : null;
  const modules = useMemo(() => (scanned === null ? null : qrModules(scanned)), [scanned]);

  useEffect(() => {
    if (!open || ask === null) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async (request: PairOfferRequest): Promise<void> => {
      if (cancelled) return;
      try {
        const next = await ask(request);
        if (cancelled) return;
        setAnswer(next);
        setBusy(false);
        if (next.state === "pending" && Date.now() < next.offer.expiresAt) {
          timer = setTimeout(() => void poll("state"), POLL_MS);
        }
      } catch (error) {
        if (cancelled) return;
        setBusy(false);
        setAnswer({ state: "unavailable", reason: error instanceof Error ? error.message : String(error) });
      }
    };
    setBusy(true);
    void poll("open");
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [open, ask, round]);

  const again = (): void => {
    setCopied(false);
    setAnswer(null);
    setRound((value) => value + 1);
  };

  const copy = async (text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={st("pair-device-dialog.pair-a-device")}
      description={st("pair-device-dialog.the-device-you-pair-reaches-this-computer")}
      className="w-[min(30rem,calc(100%-2rem))]"
      actions={actionsFor(view.kind, { onClose, again, busy })}
    >
      {view.kind === "asking" ? (
        <p className="text-prose text-muted-foreground">{st("pair-device-dialog.asking-this-computer-s-host-for-a")}</p>
      ) : view.kind === "offer" ? (
        <div className="flex flex-col gap-4">
          {modules === null ? null : (
            <QrCode
              modules={modules}
              label={st("pair-device-dialog.qr-code-for-this-computer-s-pairing")}
              className="mx-auto w-44 border border-border p-1"
            />
          )}
          <p data-pair-code className="text-center font-mono text-2xl tracking-[0.25em] text-foreground">
            {offerCode(view.offer)}
          </p>
          <Field label={st("pair-device-dialog.pairing-link")} htmlFor="pair-link" hint={linkOpens(view.offer.opens)}>
            <div className="flex items-start gap-2">
              <Input
                id="pair-link"
                mono
                readOnly
                value={view.offer.link}
                className="text-xs"
                onFocus={(event) => event.currentTarget.select()}
              />
              <Button variant="secondary" onClick={() => void copy(view.offer.link)}>
                {copied ? st("pair-device-dialog.copied") : st("pair-device-dialog.copy")}
              </Button>
            </div>
          </Field>
          <div className="rounded-lg bg-raised p-4">
            <Fingerprint
              label={st("pair-device-dialog.this-computer-s-key-sha-256")}
              value={view.offer.fingerprint.replaceAll(" ", "")}
            />
            <p className="mt-2 text-prose text-pretty text-muted-foreground">
              {st("pair-device-dialog.the-other-device-shows-the-same-groups")}
            </p>
          </div>
          {slotNote(view.offer) === undefined ? null : (
            <p className="text-prose text-pretty text-muted-foreground">{slotNote(view.offer)}</p>
          )}
          <p className="text-prose text-muted-foreground">{expiryLine(view.offer, now)}</p>
        </div>
      ) : view.kind === "paired" ? (
        view.device === null ? (
          <Notice title={st("pair-device-dialog.paired")} tone="info">
            {st("pair-device-dialog.the-device-can-open-this-computer-s")}
          </Notice>
        ) : (
          <Notice title={st("pair-device-dialog.paired-with", { name: view.device.name })} tone="info">
            {st("pair-device-dialog.device")} {view.device.id}
            {st("pair-device-dialog.it-can-open-this-computer-s-terminals")}
          </Notice>
        )
      ) : view.kind === "approval" ? (
        <Notice tone="info" title={st("pair-device-dialog.waiting-for-your-approval")}>
          {st("pair-device-dialog.the-device-that-used-this-offer-asks")}
        </Notice>
      ) : view.kind === "expired" ? (
        <Notice tone="warning" title={st("pair-device-dialog.this-offer-has-expired")}>
          {st("pair-device-dialog.open-a-new-one-to-pair-a")}
        </Notice>
      ) : (
        <Notice tone="error" title={st("pair-device-dialog.this-computer-s-host-did-not-answer")}>
          {view.reason}
        </Notice>
      )}
    </Dialog>
  );
}

function actionsFor(
  kind: ReturnType<typeof pairDeviceView>["kind"],
  { onClose, again, busy }: { readonly onClose: () => void; readonly again: () => void; readonly busy: boolean },
) {
  const done = (
    <Button variant="primary" onClick={onClose}>
      {settingsExtraT("pair-device-dialog.done")}
    </Button>
  );
  if (kind === "offer" || kind === "paired") {
    return (
      <>
        <Button variant="secondary" loading={busy} onClick={again}>
          {kind === "paired"
            ? settingsExtraT("pair-device-dialog.pair-another-device")
            : settingsExtraT("pair-device-dialog.new-code")}
        </Button>
        {done}
      </>
    );
  }
  if (kind === "expired" || kind === "unavailable") {
    return (
      <>
        <Button variant="ghost" onClick={onClose}>
          {settingsExtraT("pair-device-dialog.done")}
        </Button>
        <Button variant="primary" loading={busy} onClick={again}>
          {settingsExtraT("pair-device-dialog.try-again")}
        </Button>
      </>
    );
  }
  return done;
}
