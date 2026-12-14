import { useFlowsT } from "../i18n/catalogs/flows.ts";
import { Button, Field, Input, Notice } from "@doriface/ui";
import { useState } from "react";
import { connectionStore } from "../connection/store.ts";
import { formatCode, normalizeCode } from "./code.ts";
import type { PairingOffer } from "./fragment.ts";
import { parsePairingFragment } from "./fragment.ts";
import { ScanButton } from "./scan-button.tsx";
import { SlotLookups } from "./slot-lookups.ts";
import { offerFromScan } from "./scan.ts";
import { Steps } from "./steps.tsx";

/** Takes the 8-character code doriface-host pair shows (or its link) and moves to Verify. */
export function PairStep({
  onOffer,
  offline = false,
}: {
  readonly onOffer: (offer: PairingOffer) => void;
  readonly offline?: boolean;
}) {
  const [text, setText] = useState("");
  const t = useFlowsT();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lookups] = useState(() => new SlotLookups(connectionStore.settings.relayUrl));
  const apply = async (candidate: string): Promise<void> => {
    const link = candidate.indexOf("#");
    const code = normalizeCode(candidate);
    if (link === -1 && code === null) return setError(t("flows.pair.pairCodeRequired"));
    setBusy(true);
    const parsed = link !== -1 ? parsePairingFragment(candidate.slice(link)) : await lookups.offer(code ?? "");
    setBusy(false);
    if (parsed.ok) onOffer(parsed.offer);
    else setError(parsed.reason);
  };
  const submit = (): Promise<void> => apply(text);
  const scanned = (scannedText: string): void => {
    const parsed = offerFromScan(scannedText);
    setError(parsed.ok ? null : parsed.reason);
    if (parsed.ok) onOffer(parsed.offer);
  };
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-5 px-6 py-10">
      {offline ? (
        <Notice tone="warning" title={t("flows.pair.offline")}>
          {t("flows.pair.pairNeedsNetwork")}
        </Notice>
      ) : null}
      <Steps current={1} />
      <div className="text-center">
        <h1 className="text-2xl font-semibold text-balance text-foreground">{t("flows.pair.pairDeviceTitle")}</h1>
        <p className="mx-auto mt-1.5 max-w-measure text-base text-muted-foreground">{t("flows.pair.pairInvite")}</p>
      </div>
      <form
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Field
          label={t("flows.pair.pairCode")}
          htmlFor="pair-code"
          hint={t("flows.pair.pairCodeHint")}
          error={error ?? undefined}
        >
          <Input
            id="pair-code"
            mono
            value={text}
            invalid={error !== null}
            autoComplete="one-time-code"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="XXXX XXXX"
            className="h-(--control-lg) text-center text-lg"
            onValueChange={(value: string) => {
              const code = normalizeCode(value);
              setText(code === null ? value : formatCode(code));
              if (!value.includes("#")) lookups.typed(value);
              setError(null);
            }}
          />
        </Field>
        <p className="max-w-measure text-prose text-muted-foreground">{t("flows.pair.pairEncrypted")}</p>
        <Button type="submit" variant="primary" size="lg" loading={busy} disabled={text.trim() === ""}>
          {t("flows.pair.pair")}
        </Button>
      </form>
      <ScanButton onText={scanned} />
    </main>
  );
}
