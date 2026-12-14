import { Button } from "@doriface/ui";
import { useState } from "react";
import {
  readTimings,
  resetTimings,
  summarize,
  TIMING_KINDS,
  type TimingKind,
  type TimingLog,
} from "./interaction-timings.ts";
import { usePanelsRuntimeT } from "../i18n/catalogs/panels-runtime.ts";

/** The clipboard write, refused as a rejection where the page has no clipboard (an insecure origin). */
const copyReport = async (text: string): Promise<void> => navigator.clipboard.writeText(text);

const LABEL = {
  firstScreen: "interaction-timings-panel.first-screen-after-a-load",
  tap: "interaction-timings-panel.tap-to-next-paint",
  terminalOpen: "interaction-timings-panel.tap-to-terminal-drawn",
} as const satisfies Readonly<Record<TimingKind, string>>;

/** Every build's summaries as one line to paste: the same numbers the panel shows, with the device they came from. */
export function timingsReport(log: TimingLog): string {
  const builds = log.builds.map(({ build, samples }) => ({
    build,
    ...Object.fromEntries(TIMING_KINDS.map((kind) => [kind, summarize(samples[kind])])),
  }));
  return JSON.stringify({
    ua: navigator.userAgent,
    dpr: window.devicePixelRatio,
    builds,
    at: new Date().toISOString(),
  });
}

/** The /perf page's timings of what this device waited for, by build (interaction-timings.ts). */
export function InteractionTimingsPanel({ className }: { readonly className: string }) {
  const t = usePanelsRuntimeT();
  const [log, setLog] = useState(() => readTimings());
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <section role="group" aria-label={t("interaction-timings-panel.timings-on-this-device")} className={className}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-medium">{t("interaction-timings-panel.timings-on-this-device")}</h2>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              void copyReport(timingsReport(log)).then(
                () => setCopied("copied"),
                () => setCopied("failed"),
              )
            }
          >
            {copied === "copied"
              ? t("interaction-timings-panel.copied")
              : copied === "failed"
                ? t("interaction-timings-panel.copy-failed")
                : t("interaction-timings-panel.copy-timings")}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              resetTimings();
              setLog(readTimings());
            }}
          >
            {t("interaction-timings-panel.reset")}
          </Button>
        </div>
      </div>
      {log.builds.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {t("interaction-timings-panel.nothing-timed-yet-use-the-app-then-come")}
        </p>
      ) : (
        log.builds.map(({ build, samples }) => (
          <div
            key={build}
            role="status"
            aria-label={t("interaction-timings-panel.timings-for-build", { build })}
            className="flex flex-col gap-1 font-mono text-xs"
          >
            <span className="text-muted-foreground">{build}</span>
            {TIMING_KINDS.map((kind) => {
              const { n, p50, p90, max } = summarize(samples[kind]);
              return (
                <span key={kind}>
                  {t(LABEL[kind])}:{" "}
                  {n === 0
                    ? t("interaction-timings-panel.none-yet")
                    : t("interaction-timings-panel.median-p50-ms-90-p90-ms-worst-max", { p50, p90, max, n })}
                </span>
              );
            })}
          </div>
        ))
      )}
    </section>
  );
}
