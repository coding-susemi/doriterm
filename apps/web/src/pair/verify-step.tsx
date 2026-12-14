import { getLocale, type Locale } from "@doriface/i18n";
import { flowsT, useFlowsT } from "../i18n/catalogs/flows.ts";
import { Button, Fingerprint, Notice } from "@doriface/ui";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { connectionStore } from "../connection/store.ts";
import { deviceName } from "./device-name.ts";
import type { OfferSecret, PairingOffer } from "./fragment.ts";
import { pairAndOpen } from "./handshake.ts";
import { guideStore } from "./first-run-guide.ts";
import { Steps } from "./steps.tsx";
import { trackOnboardingStep, trackPairingAttempted } from "../telemetry/track.ts";

type Outcome =
  | { readonly kind: "pending" }
  | { readonly kind: "pairing" }
  | { readonly kind: "paired" }
  | { readonly kind: "failed"; readonly reason: string }
  | { readonly kind: "rejected" };

/** What a key mismatch means: a typed code may have reached another host, a link may not come from yours. */
const mismatch = (locale: Locale = getLocale()): Readonly<Record<OfferSecret["mode"], string>> => ({
  code: flowsT("flows.pair.wrongCodeKey", undefined, locale),
  link: flowsT("flows.pair.wrongLinkKey", undefined, locale),
});
export const MISMATCH = mismatch("en");

/** The person compares the host key with what the host printed; only a match runs the pairing handshake. */
export function VerifyStep({ offer }: { readonly offer: PairingOffer }) {
  const t = useFlowsT();
  const [outcome, setOutcome] = useState<Outcome>({ kind: "pending" });
  useEffect(() => trackOnboardingStep("key_check_shown"), []);
  const match = async (): Promise<void> => {
    trackOnboardingStep("key_check_matched");
    setOutcome({ kind: "pairing" });
    try {
      await pairAndOpen(offer, deviceName(), connectionStore);
    } catch (error) {
      setOutcome({ kind: "failed", reason: error instanceof Error ? error.message : String(error) });
      return;
    }
    guideStore.start();
    setOutcome({ kind: "paired" });
  };
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-5 px-6 py-10">
      <Steps current={2} />
      <div className="text-center">
        <h1 className="text-2xl font-semibold text-balance text-foreground">{t("flows.pair.checkKey")}</h1>
        <p className="mx-auto mt-1.5 max-w-measure text-base text-muted-foreground">
          {t("flows.pair.fingerprintCommand", { command: "doriface-host fingerprint" })}
        </p>
      </div>
      <div className="rounded-lg bg-raised p-4">
        <Fingerprint label={t("flows.pair.keySha256")} value={offer.fingerprint.replaceAll(" ", "")} />
      </div>
      <Result
        mode={offer.secret.mode}
        outcome={outcome}
        onMatch={() => void match()}
        onReject={() => {
          trackOnboardingStep("key_check_mismatched");
          trackPairingAttempted(offer.secret.mode, "cancelled", "cancelled");
          setOutcome({ kind: "rejected" });
        }}
      />
    </main>
  );
}

function Result({
  mode,
  outcome,
  onMatch,
  onReject,
}: {
  readonly mode: OfferSecret["mode"];
  readonly outcome: Outcome;
  readonly onMatch: () => void;
  readonly onReject: () => void;
}) {
  const t = useFlowsT();
  switch (outcome.kind) {
    case "pending":
    case "pairing":
      return (
        <div className="flex flex-col gap-2">
          <Button variant="primary" size="lg" loading={outcome.kind === "pairing"} onClick={onMatch}>
            {t("flows.pair.keysMatch")}
          </Button>
          <Button variant="ghost" size="lg" disabled={outcome.kind === "pairing"} onClick={onReject}>
            {t("flows.pair.keysDiffer")}
          </Button>
        </div>
      );
    case "paired":
      return (
        <>
          <Notice title={t("flows.pair.paired")}>{t("flows.pair.pairedBody")}</Notice>
          <Button variant="primary" size="lg" render={<Link to="/" />}>
            {t("flows.pair.openTerminals")}
          </Button>
        </>
      );
    case "failed":
      return (
        <>
          <Notice tone="error" title={t("flows.pair.pairIncomplete")}>
            {outcome.reason}
          </Notice>
          <Button variant="secondary" size="lg" render={<a href="/pair" />}>
            {t("flows.pair.tryAgain")}
          </Button>
        </>
      );
    case "rejected":
      return (
        <>
          <Notice tone="error" title={t("flows.pair.doNotPair")}>
            {t(mode === "code" ? "flows.pair.wrongCodeKey" : "flows.pair.wrongLinkKey")}
          </Notice>
          <Button variant="secondary" size="lg" render={<Link to="/" />}>
            {t("flows.pair.back")}
          </Button>
        </>
      );
  }
}
