import { useFlowsT } from "../i18n/catalogs/flows.ts";
import { Button } from "@doriface/ui";
import { useState } from "react";
import { useConnection } from "../connection/store.ts";
import { isIos, runsInstalled } from "../device/install.ts";
import { useStorageMark } from "../storage/storage-mark.ts";
import { ConnectDeviceSheet } from "../workspace/connect-device-dialog.tsx";
import { RestoreEntry } from "../restore/restore-entry.tsx";
import type { PairingOffer } from "./fragment.ts";
import { InviteField } from "./invite-field.tsx";
import { StorageMarkNotice } from "./storage-mark-notice.tsx";

/** The same entry point for a fresh tab and a separate, empty iOS home-screen storage partition. */
export function JoinEntry({ onOffer }: { readonly onOffer: (offer: PairingOffer) => void }) {
  const connection = useConnection();
  const t = useFlowsT();
  const [connecting, setConnecting] = useState(false);
  const mark = useStorageMark();
  const marked = mark.kind !== "new" && connection.phase === "unconfigured";
  const restoreFirst = marked && mark.kind === "cleared";
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-5 px-4 py-10 md:px-6">
      <h1 className="text-2xl font-semibold text-balance">{t("flows.pair.joinMesh")}</h1>
      <p className="max-w-measure text-base text-muted-foreground">{t("flows.pair.findInvite")}</p>
      {marked ? (
        <StorageMarkNotice mark={mark} />
      ) : runsInstalled() && connection.phase === "unconfigured" ? (
        <p className="max-w-measure text-prose text-muted-foreground">
          {t("flows.pair.separateDevice")}
          {isIos() ? t("flows.pair.separateHomeScreen") : t("flows.pair.separateInstalled")}{" "}
          {isIos() ? t("flows.pair.iosClearedApp") : t("flows.pair.browserClearedApp")} {t("flows.pair.pairHere")}
        </p>
      ) : null}
      {connection.phase === "open" ? (
        <>
          <Button size="lg" onClick={() => setConnecting(true)}>
            {t("flows.pair.connectDevice")}
          </Button>
          {connecting ? (
            <ConnectDeviceSheet connection={connection.connection} onClose={() => setConnecting(false)} />
          ) : null}
          <h2 className="border-t border-border pt-4 font-semibold text-foreground">{t("flows.pair.haveInvite")}</h2>
        </>
      ) : null}
      {restoreFirst ? <RestoreEntry primary /> : null}
      <InviteField onOffer={onOffer} />
      {/* A restore installs into this app's own default slot: offered only to an app with no connection yet. */}
      {restoreFirst || connection.phase !== "unconfigured" ? null : <RestoreEntry primary={false} />}
      {connection.phase === "open" ? null : (
        <Button size="lg" render={<a href="/settings#connect" />}>
          {t("flows.pair.fromTerminal")}
        </Button>
      )}
    </main>
  );
}
