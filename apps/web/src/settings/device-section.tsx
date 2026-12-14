import { settingsExtraT, useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import { Button, SegmentedControl, SettingRow, Switch } from "@doriface/ui";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { desktopBackgroundSetting } from "../desktop/bridge.ts";
import { guideStore } from "../pair/first-run-guide.ts";
import { install, isIos, useInstallOffer } from "../device/install.ts";
import { keepAwakeStore, screenWakeLock, useKeepAwake } from "../device/keep-awake.ts";
import { useBrowserMembership } from "../mesh/membership-state.ts";
import { BackgroundRow } from "./background-row.tsx";
import { StorageRow } from "./storage-row.tsx";
import { setEdgeProbe, useEdgeProbe } from "../pwa/edge-probe.ts";
import { desktopUpdateSetting } from "../desktop/update-setting.ts";
import { UpdateChannelRow } from "./update-channel-row.tsx";
import type { DisplayMode } from "../terminal/prediction-display.ts";
import { predictionModeStore, usePredictionMode } from "../terminal/prediction-mode.ts";
import { trackOnboardingStep } from "../telemetry/track.ts";

function getPredictModes() {
  return [
    { value: "adaptive", label: settingsExtraT("device-section.on-slow-links") },
    { value: "always", label: settingsExtraT("device-section.always") },
    { value: "never", label: settingsExtraT("device-section.off") },
  ] as const;
}
import { BrowserInvite } from "./browser-invite.tsx";

/** The bundle this app runs: its version and, for a deployed build, its commit, so a Home Screen app can be told apart. */
function buildStamp(): string {
  const sha = String(import.meta.env["VITE_BUILD_SHA"] ?? "");
  const version = String(import.meta.env["VITE_BUILD_VERSION"] ?? "");
  return sha === ""
    ? settingsExtraT("device-section.doriterm-local-build", { version: version })
    : `Doriterm ${version} (${sha.slice(0, 7)})`;
}

/** Settings that belong to this browser or device rather than to an account: the screen, and installing the app. */
export function DeviceSection() {
  const st = useSettingsExtraT();
  const keepAwake = useKeepAwake();
  const predictMode = usePredictionMode();
  const offer = useInstallOffer();
  const mesh = useBrowserMembership();
  const [background] = useState(() => desktopBackgroundSetting());
  const [updates] = useState(() => desktopUpdateSetting());
  const edgeProbe = useEdgeProbe();
  const offered = offer !== null;
  useEffect(() => {
    if (offered) trackOnboardingStep("install_offer_shown");
  }, [offered]);
  const rows = [
    <StorageRow key="storage" />,
    background === null ? null : <BackgroundRow key="background" setting={background} />,
    updates === null ? null : <UpdateChannelRow key="update-channel" setting={updates} />,
    screenWakeLock() === null ? null : (
      <SettingRow
        key="keep-awake"
        inline
        title={st("device-section.keep-the-screen-awake")}
        description={st("device-section.while-a-terminal-is-on-screen-released")}
        control={
          <Switch
            aria-label={st("device-section.keep-the-screen-awake")}
            checked={keepAwake}
            onCheckedChange={(checked) => keepAwakeStore.set(checked)}
          />
        }
      />
    ),
    <SettingRow
      key="predict-typing"
      title={st("device-section.show-typing-before-the-host-echoes-it")}
      description={st("device-section.draws-what-you-type-at-once-underlined")}
      control={
        <SegmentedControl<DisplayMode>
          label={st("device-section.show-typing-before-the-host-echoes-it")}
          options={getPredictModes()}
          value={predictMode}
          onValueChange={(mode) => predictionModeStore.set(mode)}
        />
      }
    />,
    offer?.kind === "prompt" ? (
      <SettingRow
        key="install"
        inline
        title={st("device-section.install-doriterm")}
        description={st("device-section.opens-in-its-own-window-from-the")}
        control={
          <Button
            onClick={() =>
              void install(offer.prompt).then((accepted) => accepted && trackOnboardingStep("install_offer_accepted"))
            }
          >
            {st("device-section.install")}
          </Button>
        }
      />
    ) : offer?.kind === "ios" && mesh.phase === "joined" ? (
      <BrowserInvite key="install" />
    ) : offer?.kind === "ios" ? (
      <SettingRow
        key="install"
        title={st("device-section.add-to-home-screen")}
        description={st("device-section.in-safari-tap-share-then-add-to")}
        control={null}
      />
    ) : null,
    // The top-edge readout (#2867), reachable from a Home Screen app, which has no address bar for ?edgeprobe=1. It
    // describes iOS's top-edge blur, so only an iPhone or iPad shows the row.
    !isIos() ? null : (
      <SettingRow
        key="edge-probe"
        inline
        title={st("device-section.show-the-top-edge-readout")}
        description={st("device-section.a-line-at-the-bottom-of-the")}
        control={
          <Switch
            aria-label={st("device-section.show-the-top-edge-readout")}
            checked={edgeProbe}
            onCheckedChange={(on) => setEdgeProbe(on)}
          />
        }
      />
    ),
    <SettingRow
      key="guide"
      inline
      title={st("device-section.getting-started")}
      description={st("device-section.the-first-run-steps-start-an-agent")}
      control={
        <Button render={<Link to="/" />} onClick={() => guideStore.start()}>
          {st("device-section.show-again")}
        </Button>
      }
    />,
    <SettingRow
      key="timings"
      inline
      title={st("device-section.timings-on-this-device")}
      description={st("device-section.how-long-taps-terminals-and-loads-took")}
      control={<Button render={<Link to="/perf" />}>{st("device-section.open")}</Button>}
    />,
    <SettingRow key="build" title={st("device-section.build")} description={buildStamp()} control={null} />,
  ].filter((row) => row !== null);
  return <div className="flex flex-col">{rows}</div>;
}
