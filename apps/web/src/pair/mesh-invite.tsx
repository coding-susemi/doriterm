import { useFlowsT } from "../i18n/catalogs/flows.ts";
import { base64urlEncode } from "@doriface/crypto";
import { checkName } from "@doriface/mesh";
import { Button, Field, Input, Notice } from "@doriface/ui";
import { useState } from "react";
import { desktopMeshJoin } from "../desktop/mesh-join.ts";
import { isIos, runsInstalled } from "../device/install.ts";
import { deviceName } from "./device-name.ts";
import type { PairingOffer } from "./fragment.ts";
import { carryInvite } from "./invite-handoff.ts";
import { JoinThisComputer } from "./join-this-computer.tsx";
import { useBrowserJoin } from "./use-browser-join.ts";
import { VerifyStep } from "./verify-step.tsx";
import { meshNameOf } from "../mesh/member-name.ts";

/** A browser joins with its own card, and only its person's answer confirms the shared join ceremony. */
export function MeshInvite({ offer }: { readonly offer?: PairingOffer }) {
  const flow = useBrowserJoin();
  const t = useFlowsT();
  const [machineJoin] = useState(() => desktopMeshJoin());
  const installed = runsInstalled();
  const [name, setName] = useState(() => meshNameOf(`${deviceName(undefined, "en")}${installed ? "-app" : ""}`));
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string>();
  const state = flow.state;
  // A typed code from `doriface-host pair` opens a device pairing: the same code pairs this browser with that host.
  if (flow.device !== undefined) return <VerifyStep offer={flow.device} />;
  const transfer = async (): Promise<void> => {
    if (offer?.secret.mode !== "link") return;
    try {
      const params = new URLSearchParams({
        h: offer.hostId,
        k: base64urlEncode(offer.noiseStaticPub),
        s: base64urlEncode(offer.signPub),
        p: base64urlEncode(offer.secret.linkSecret),
        r: offer.relayUrl,
        m: "1",
      });
      await carryInvite(`${location.origin}/pair#${params}`);
      setCopied(true);
    } catch (error) {
      setCopyError(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-5 px-4 py-10 md:px-6">
      {state?.phase === "comparing" || state?.phase === "waiting" ? (
        <>
          <h1 className="text-2xl font-semibold text-balance">
            {state.phase === "comparing"
              ? t("flows.pair.compareCode", { inviter: flow.inviter })
              : t("flows.pair.waitApproval", { inviter: flow.inviter })}
          </h1>
          <p
            aria-label={t("flows.pair.joinCode")}
            className="text-center text-4xl font-semibold tracking-widest tabular-nums"
          >
            {state.code}
          </p>
          <p className="max-w-measure text-base text-muted-foreground">
            {t("flows.pair.checkInviteSource", { inviter: flow.inviter })}
          </p>
          {installed && isIos() ? (
            <p className="text-prose text-muted-foreground">{t("flows.pair.approveInSafari")}</p>
          ) : null}
          {state.phase === "comparing" ? (
            <div className="flex flex-col gap-2">
              <Button variant="primary" size="lg" onClick={() => flow.answer(true)}>
                {t("flows.pair.codesMatch")}
              </Button>
              <Button size="lg" onClick={() => flow.answer(false)}>
                {t("flows.pair.codesDiffer")}
              </Button>
            </div>
          ) : null}
        </>
      ) : state?.phase === "mismatch" ? (
        <Notice title={t("flows.pair.notJoined")} tone="warning">
          {t("flows.pair.wrongMesh")}
        </Notice>
      ) : state?.phase === "refused" || flow.failure !== undefined ? (
        <>
          <Notice title={t("flows.pair.notJoined")} tone="error">
            {state?.phase === "refused" ? state.reason : flow.failure} {t("flows.pair.membershipNotAdded")}
          </Notice>
          <Button render={<a href="/join" />}>{t("flows.pair.joinAgain")}</Button>
        </>
      ) : state?.phase === "interrupted" ? (
        <Notice title={t("flows.pair.resumingJoin")}>{t("flows.pair.resumingJoinBody")}</Notice>
      ) : (
        <>
          <h1 className="text-2xl font-semibold text-balance">{t("flows.pair.joinThisMesh")}</h1>
          {machineJoin === null || offer === undefined ? null : <JoinThisComputer offer={offer} join={machineJoin} />}
          <p className="max-w-measure text-base text-muted-foreground">{t("flows.pair.browserMembership")}</p>
          <Field label={t("flows.pair.browserName")} htmlFor="mesh-member-name" hint={t("flows.pair.browserNameHint")}>
            <Input id="mesh-member-name" value={name} onValueChange={setName} maxLength={32} />
          </Field>
          {offer?.secret.mode === "link" && isIos() && !installed ? (
            <Button onClick={() => void transfer()}>{t("flows.pair.joinHomeApp")}</Button>
          ) : null}
          {copied ? <Notice title={t("flows.pair.inviteCopied")}>{t("flows.pair.inviteCopiedBody")}</Notice> : null}
          {copyError === undefined ? null : (
            <Notice title={t("flows.pair.copyFailed")} tone="error">
              {copyError}
            </Notice>
          )}
          <Button
            variant="primary"
            size="lg"
            loading={flow.busy}
            disabled={offer === undefined || !checkName(name)}
            onClick={() => void flow.start(offer, name)}
          >
            {t("flows.pair.join")}
          </Button>
          <details className="text-prose text-muted-foreground">
            <summary>{t("flows.pair.meantAddComputer")}</summary>
            <p className="my-3">{t("flows.pair.joinComputerInstructions")}</p>
            <code className="block rounded-md bg-raised p-3 text-foreground">doriface-host mesh join &lt;link&gt;</code>
          </details>
        </>
      )}
      {state?.phase === "mismatch" ? (
        <>
          <Button render={<a href="/join" />}>{t("flows.pair.newInvite")}</Button>
        </>
      ) : null}
    </main>
  );
}
