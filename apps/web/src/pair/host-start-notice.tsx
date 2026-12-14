import { getLocale, type Locale } from "@doriface/i18n";
import { flowsT, useFlowsT } from "../i18n/catalogs/flows.ts";
import { Button, Notice, useLocale } from "@doriface/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { desktopHcChooser, desktopHcInstaller, type HostStartFailure } from "../desktop/bridge.ts";
import { HERDR_CORE_URL, hostStartCopy } from "../desktop/host-start-copy.ts";

/** The failures a different hc can fix. */
const HC_FAILURES: ReadonlySet<string> = new Set(["hc-binary-missing", "hc-version-failed"]);

/** What each phase of Install herdr-core shows while it runs. */
const installPhases = (locale: Locale = getLocale()): Readonly<Record<string, string>> => ({
  manifest: flowsT("flows.pair.coreFinding", undefined, locale),
  signature: flowsT("flows.pair.coreVerifying", undefined, locale),
  download: flowsT("flows.pair.coreDownloading", undefined, locale),
  verify: flowsT("flows.pair.coreChecksum", undefined, locale),
  extract: flowsT("flows.pair.coreUnpacking", undefined, locale),
  check: flowsT("flows.pair.coreChecking", undefined, locale),
  install: flowsT("flows.pair.coreInstalling", undefined, locale),
});

interface HostStartNoticeProps {
  readonly failure: HostStartFailure;
  readonly retrying: boolean;
  readonly onRetry: () => void;
  /** Offers Settings beside Retry, where another connection can be chosen instead. */
  readonly settings?: boolean;
}

/** This computer's host did not start: the plain cause, what to do, Retry, and the host's own output behind Details. */
export function HostStartNotice({ failure, retrying, onRetry, settings = false }: HostStartNoticeProps) {
  const t = useFlowsT();
  const locale = useLocale();
  const copy = hostStartCopy(failure);
  // A desktop app started from the Dock or Start menu reads no HC_BIN: Choose hc is how it is pointed at herdr-core.
  const chooseHc = HC_FAILURES.has(failure.code) ? desktopHcChooser() : null;
  const installHc = HC_FAILURES.has(failure.code) ? desktopHcInstaller() : null;
  const [installing, setInstalling] = useState<string | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  // A finished install starts the host again through Retry, which then shows the attempt.
  const install = (run: NonNullable<typeof installHc>): void => {
    setInstalling("manifest");
    setInstallError(null);
    run(setInstalling)
      .then((outcome) => {
        setInstalling(null);
        return "error" in outcome ? setInstallError(outcome.error) : onRetry();
      })
      .catch((error: unknown) => {
        setInstalling(null);
        setInstallError(error instanceof Error ? error.message : String(error));
      });
  };
  return (
    <Notice tone="error" title={t("flows.pair.hostNotStarted")} className="w-full max-w-md">
      <p data-host-start-code={failure.code} className="text-foreground">
        {copy.cause}
      </p>
      <p className="mt-1">
        {copy.next}
        {copy.install === true ? (
          <>
            {" "}
            <a
              className="text-foreground underline underline-offset-2"
              href={HERDR_CORE_URL}
              target="_blank"
              rel="noreferrer"
            >
              {t("flows.pair.coreGet")}
            </a>
          </>
        ) : null}
      </p>
      {installing === null ? null : (
        <p role="status" data-hc-install-phase={installing} className="mt-2 text-foreground">
          {installPhases(locale)[installing] ?? t("flows.pair.coreInstalling")}
        </p>
      )}
      {installError === null ? null : (
        <p data-hc-install-error className="mt-2 text-foreground [overflow-wrap:anywhere]">
          {t("flows.pair.coreInstallFailure")} {installError}
        </p>
      )}
      {/* Under the message, not beside it: beside, Retry and Open settings left the message about 120 px at 390 (#265). */}
      <div className="mt-3 flex flex-wrap gap-2">
        {installHc === null ? null : (
          <Button size="sm" loading={installing !== null} disabled={retrying} onClick={() => install(installHc)}>
            {installError === null ? t("flows.pair.coreInstall") : t("flows.pair.coreRetryInstall")}
          </Button>
        )}
        <Button size="sm" loading={retrying} disabled={installing !== null} onClick={onRetry}>
          {t("flows.pair.retry")}
        </Button>
        {chooseHc === null ? null : (
          <Button
            size="sm"
            variant="secondary"
            disabled={retrying || installing !== null}
            onClick={() => {
              void chooseHc().then((chosen) => (chosen === null ? undefined : onRetry()));
            }}
          >
            {t("flows.pair.chooseCore")}
          </Button>
        )}
        {settings ? (
          <Button size="sm" variant="secondary" render={<Link to="/settings" />}>
            {t("flows.pair.openSettings")}
          </Button>
        ) : null}
      </div>
      <details className="mt-2">
        <summary className="cursor-pointer text-xs select-none">{t("flows.pair.details")}</summary>
        <pre className="mt-1 max-h-40 overflow-auto rounded-md bg-raised p-2 font-mono text-xs break-all whitespace-pre-wrap text-foreground">
          {failure.details}
        </pre>
      </details>
    </Notice>
  );
}
