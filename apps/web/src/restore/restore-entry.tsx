import { Button, Notice } from "@doriface/ui";
import { useState } from "react";
import { browserPasskey } from "./passkey.ts";
import { type PreparedRestore, prepareRestore } from "./restore.ts";
import { usePanelsRuntimeT } from "../i18n/catalogs/panels-runtime.ts";

export function RestoreEntry({ primary }: { readonly primary: boolean }) {
  const t = usePanelsRuntimeT();
  const [attempt, setAttempt] = useState<PreparedRestore>();
  const [state, setState] = useState<"idle" | "busy" | "waiting" | "off">("idle");
  const [message, setMessage] = useState<string>();
  if (browserPasskey() === undefined) return null;

  const run = async () => {
    const passkey = browserPasskey();
    if (passkey === undefined) return;
    setMessage(undefined);
    setState("busy");
    let prepared = attempt;
    try {
      prepared ??= await prepareRestore(passkey, "restored-phone");
      setAttempt(prepared);
      const result = await prepared.attempt();
      if (result === "waiting") setState("waiting");
      else {
        setAttempt(undefined);
        if (result === "restored") location.assign("/");
        else if (result === "restore-off") setState("off");
        else {
          setState("idle");
          setMessage(
            result === "denied"
              ? t("restore-entry.a-member-declined-this-restore-ask-a-member")
              : t("restore-entry.this-mesh-cannot-restore-with-a-passkey-yet"),
          );
        }
      }
    } catch (error) {
      setState(prepared === undefined ? "idle" : "waiting");
      setMessage(error instanceof Error ? error.message : t("restore-entry.ask-a-member-for-an-invite-and-to"));
    }
  };

  if (state === "off")
    return (
      <Notice title={t("restore-entry.device-restored-passkey-restore-is-off")}>
        {t("restore-entry.you-can-set-it-up-again-in-settings")}{" "}
        <Button render={<a href="/" />}>{t("restore-entry.open-doriterm")}</Button>
      </Notice>
    );

  return (
    <section
      className="flex flex-col gap-2"
      aria-label={t("restore-entry.passkey-restore")}
      data-restore={primary ? "primary" : "secondary"}
    >
      {state === "waiting" && attempt !== undefined ? (
        <Notice title={t("restore-entry.waiting-for-a-mesh-member")}>
          {t("restore-entry.compare-this-code-with-the-member-approving-the")} <strong>{attempt.code}</strong>.
        </Notice>
      ) : null}
      {message === undefined ? null : <p role="status">{message}</p>}
      <div className="flex flex-wrap gap-2">
        <Button
          size="lg"
          variant={primary ? "primary" : "secondary"}
          disabled={state === "busy"}
          onClick={() => void run()}
        >
          {attempt === undefined ? t("restore-entry.restore-with-a-passkey") : t("restore-entry.check-for-approval")}
        </Button>
        {attempt === undefined || state === "busy" ? null : (
          <Button
            variant="ghost"
            onClick={() => {
              attempt.discard();
              setAttempt(undefined);
              setState("idle");
              setMessage(undefined);
            }}
          >
            {t("restore-entry.cancel-restore")}
          </Button>
        )}
      </div>
    </section>
  );
}
