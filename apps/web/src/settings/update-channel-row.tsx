import { settingsExtraT, useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import { Button, SegmentedControl, SettingRow } from "@doriface/ui";
import { useEffect, useState } from "react";
import type { DesktopUpdateStatus, UpdateChannel, UpdateSetting } from "../desktop/update-setting.ts";

function getChannels() {
  return [
    { value: "stable", label: settingsExtraT("update-channel-row.stable") },
    { value: "beta", label: settingsExtraT("update-channel-row.beta") },
  ] as const;
}

/** One line per updater state, so a failed check, a stalled download and a build too old to update are each named. */
export function statusLine(status: DesktopUpdateStatus | null): string {
  if (status === null) return settingsExtraT("update-channel-row.updates-come-from-get-doriterm-com");
  switch (status.state) {
    case "idle":
      return settingsExtraT("update-channel-row.doriterm-checks-for-updates-at-launch-and");
    case "checking":
      return settingsExtraT("update-channel-row.checking-for-an-update");
    case "current":
      return settingsExtraT("update-channel-row.doriterm-is-up-to-date");
    case "downloading":
      return settingsExtraT("update-channel-row.downloading-doriterm", {
        version: status.version,
        percent: status.percent,
      });
    case "ready":
      return settingsExtraT("update-channel-row.doriterm-is-downloaded-restart-to-install-it", {
        version: status.version,
      });
    case "failed":
      if (status.reason === "check")
        return settingsExtraT("update-channel-row.the-update-check-failed", { message: status.message });
      if (status.reason === "download")
        return settingsExtraT("update-channel-row.the-update-download-failed", { message: status.message });
      return status.message;
  }
}

/** The shell's saved channel and the updater's status, subscribed while mounted and stopped on unmount (#2252). */
export function useUpdateState(setting: UpdateSetting) {
  const [channel, setChannel] = useState<UpdateChannel | null>(null);
  const [status, setStatus] = useState<DesktopUpdateStatus | null>(null);
  useEffect(() => {
    let live = true;
    setting.channel().then(
      (saved) => live && setChannel(saved),
      (error: unknown) => console.error(`update channel: ${String(error)}`),
    );
    const stop = setting.onStatus((next) => live && setStatus(next));
    return () => {
      live = false;
      stop();
    };
  }, [setting]);
  return { channel, setChannel, status };
}

/**
 * The desktop app's Update channel (#1969): stable by default, beta for prereleases. The control waits for the shell's
 * saved channel and goes back when the shell did not keep a change; the description is the updater's status.
 */
export function UpdateChannelRow({ setting }: { readonly setting: UpdateSetting }) {
  const st = useSettingsExtraT();
  const { channel, setChannel, status } = useUpdateState(setting);
  const change = (next: UpdateChannel): void => {
    const was = channel;
    setChannel(next);
    setting.setChannel(next).then(
      (kept) => kept || setChannel(was),
      (error: unknown) => {
        console.error(`update channel: ${String(error)}`);
        setChannel(was);
      },
    );
  };
  const busy = status?.state === "checking" || status?.state === "downloading";
  return (
    <SettingRow
      title={st("update-channel-row.update-channel")}
      description={statusLine(status)}
      control={
        <div className="flex items-center gap-2">
          {channel === null ? null : (
            <SegmentedControl<UpdateChannel>
              label={st("update-channel-row.update-channel")}
              options={getChannels()}
              value={channel}
              onValueChange={change}
            />
          )}
          <Button disabled={busy} onClick={() => void setting.check()}>
            {st("update-channel-row.check-now")}
          </Button>
        </div>
      }
    />
  );
}
