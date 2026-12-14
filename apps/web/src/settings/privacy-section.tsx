import { settingsExtraT, useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import { Button, Dialog, Notice, SettingRow, Switch, useToastManager } from "@doriface/ui";
import { useState } from "react";
import { openPolicyLink } from "../desktop/telemetry-bridge.ts";
import type { HostSyncStatus, TelemetryForgetAnswer } from "../telemetry/consent.ts";
import { ENV_DISABLED_REASON, TELEMETRY_LINKS } from "../telemetry/feature-flag.ts";
import { forgetTelemetryData, telemetryConsentStore, useTelemetryConsent } from "../telemetry/runtime.ts";
import { SectionHeader, SettingsCard } from "./settings-layout.tsx";

function hostSyncText(status: HostSyncStatus): string {
  switch (status.state) {
    case "synced":
      return settingsExtraT("privacy-section.synced-to-this-computer-s-bundled-doriface");
    case "idle":
      return settingsExtraT("privacy-section.applies-automatically-when-this-computer-s-bundled");
    case "unavailable":
      return settingsExtraT("privacy-section.could-not-reach-the-running-host-applies", { reason: status.reason });
  }
}

function forgetSummary({ result, hostForgotten }: TelemetryForgetAnswer): string {
  const host = hostForgotten ? settingsExtraT("privacy-section.bundled-host-data-was-cleared-too") : "";
  if (result.kind === "remote_failed") {
    return settingsExtraT("privacy-section.the-unsent-local-queue-was-cleared-but", { host: host });
  }
  if (result.remoteScheduled) {
    return settingsExtraT("privacy-section.erasure-requested-completes-within-days-local-queue", {
      value1: String(result.deadlineDays ?? 30),
      host: host,
    });
  }
  return settingsExtraT("privacy-section.local-telemetry-queue-cleared-no-collector-records", { host: host });
}

const reportError = (error: unknown): void => console.error(`telemetry consent: ${String(error)}`);

/**
 * Settings > Privacy: independent switches for usage analytics (OTLP) and crash reporting (Sentry), one-click Turn off
 * all, local queue deletion on opt-out, collector `/v1/forget` erasure, and Desktop -> bundled Host sync (#3471).
 */
export function PrivacySection() {
  const st = useSettingsExtraT();
  const { status, hostSync, usageOn: usageChecked, crashOn: crashChecked } = useTelemetryConsent();
  const { featureEnabled, envDisabled, sentryEnvDisabled } = status;
  const [confirmForget, setConfirmForget] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  const [lastForget, setLastForget] = useState<string | null>(null);
  const toast = useToastManager();

  const allOff = !usageChecked && !crashChecked;

  const runForget = async (): Promise<void> => {
    setForgetting(true);
    try {
      const outcome = await forgetTelemetryData();
      const summary = forgetSummary(outcome);
      setLastForget(summary);
      setConfirmForget(false);
      toast.add({
        title:
          outcome.result.kind === "remote_failed"
            ? st("privacy-section.local-data-cleared")
            : st("privacy-section.telemetry-data-deleted"),
        description: summary,
      });
    } finally {
      setForgetting(false);
    }
  };

  return (
    <>
      <p className="max-w-measure px-(--settings-caption-inset) text-(length:--settings-row-detail) leading-5 text-pretty text-muted-foreground">
        {st("privacy-section.terminal-output-commands-file-paths-keys-and")}
      </p>
      {featureEnabled ? null : (
        <Notice tone="info" title={st("privacy-section.collection-is-paused-in-this-build")}>
          {st("privacy-section.telemetry-and-crash-reporting-are-turned-off")}
        </Notice>
      )}
      <section className="flex flex-col">
        <SectionHeader title={st("privacy-section.diagnostics-analytics")} />
        <SettingsCard>
          {envDisabled ? (
            <SettingRow
              inline
              title={st("privacy-section.usage-analytics")}
              description={st("privacy-section.anonymous-app-launch-pairing-session-and-mesh")}
              disabledReason={ENV_DISABLED_REASON}
              control={(reason) => (
                <Switch aria-label={st("privacy-section.usage-analytics")} checked={false} disabled {...reason} />
              )}
            />
          ) : (
            <SettingRow
              inline
              title={st("privacy-section.usage-analytics")}
              description={st("privacy-section.anonymous-app-launch-pairing-session-and-mesh")}
              control={
                <Switch
                  aria-label={st("privacy-section.usage-analytics")}
                  checked={usageChecked}
                  onCheckedChange={(checked) => telemetryConsentStore.setUsageAnalytics(checked).catch(reportError)}
                />
              }
            />
          )}
          {sentryEnvDisabled ? (
            <SettingRow
              inline
              title={st("privacy-section.crash-reports")}
              description={st("privacy-section.error-and-crash-diagnostics-only-performance-traces")}
              disabledReason={ENV_DISABLED_REASON}
              control={(reason) => (
                <Switch aria-label={st("privacy-section.crash-reports")} checked={false} disabled {...reason} />
              )}
            />
          ) : (
            <SettingRow
              inline
              title={st("privacy-section.crash-reports")}
              description={st("privacy-section.error-and-crash-diagnostics-only-performance-traces")}
              control={
                <Switch
                  aria-label={st("privacy-section.crash-reports")}
                  checked={crashChecked}
                  onCheckedChange={(checked) => telemetryConsentStore.setCrashReporting(checked).catch(reportError)}
                />
              }
            />
          )}
          <SettingRow
            inline
            title={st("privacy-section.turn-off-all-telemetry")}
            description={st("privacy-section.turns-off-both-usage-analytics-and-crash")}
            control={
              <Button
                variant="secondary"
                disabled={allOff}
                onClick={() => {
                  telemetryConsentStore.declineAll().catch(reportError);
                  toast.add({
                    title: st("privacy-section.all-telemetry-turned-off"),
                    description: st("privacy-section.usage-analytics-and-crash-reports-are-disabled"),
                  });
                }}
              >
                {st("privacy-section.turn-off-all")}
              </Button>
            }
          />
        </SettingsCard>
      </section>
      <section className="flex flex-col">
        <SectionHeader title={st("privacy-section.your-data")} />
        <SettingsCard>
          <SettingRow
            inline
            title={st("privacy-section.delete-my-telemetry-data")}
            description={lastForget ?? st("privacy-section.deletes-the-local-queue-rotates-and-removes")}
            control={
              <Button variant="secondary" onClick={() => setConfirmForget(true)}>
                {st("privacy-section.delete-data")}
              </Button>
            }
          />
          {telemetryConsentStore.desktop ? (
            <SettingRow
              title={st("privacy-section.bundled-host-daemon")}
              description={hostSyncText(hostSync)}
              control={null}
            />
          ) : null}
          <SettingRow
            inline
            title={st("privacy-section.privacy-policy")}
            description={st("privacy-section.how-doriterm-handles-data-international-transfers-and")}
            control={
              <Button variant="secondary" onClick={() => openPolicyLink(TELEMETRY_LINKS.privacy)}>
                {st("privacy-section.open")}
              </Button>
            }
          />
          <SettingRow
            inline
            title={st("privacy-section.telemetry-notice")}
            description={st("privacy-section.exact-list-of-telemetry-fields-retention-windows")}
            control={
              <Button variant="secondary" onClick={() => openPolicyLink(TELEMETRY_LINKS.telemetry)}>
                {st("privacy-section.open")}
              </Button>
            }
          />
        </SettingsCard>
      </section>
      <Dialog
        open={confirmForget}
        onOpenChange={setConfirmForget}
        alert
        title={st("privacy-section.delete-telemetry-data")}
        description={st("privacy-section.this-clears-any-unsent-local-events-submits")}
        actions={
          <>
            <Button variant="ghost" disabled={forgetting} onClick={() => setConfirmForget(false)}>
              {st("privacy-section.cancel")}
            </Button>
            <Button variant="destructive" loading={forgetting} onClick={() => void runForget()}>
              {st("privacy-section.delete-data-2")}
            </Button>
          </>
        }
      />
    </>
  );
}
