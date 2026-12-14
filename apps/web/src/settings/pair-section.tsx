import { useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import { SettingRow } from "@doriface/ui";
import { Command } from "../mesh/mesh-rows.tsx";
import { PairDeviceOffer } from "./pair-device-offer.tsx";

/**
 * How another computer or a phone joins this one. Both directions are commands on the host, so this group on Machines
 * names them and says where the join waits; a pending join is approved under In your mesh, on the same screen. On the
 * desktop app it also offers this computer without a command line, since that is the answer a reader who opened it
 * is looking for (review of #772).
 */
export function PairSection() {
  const st = useSettingsExtraT();
  return (
    <div className="flex flex-col">
      <PairDeviceOffer />
      <SettingRow
        title={st("pair-section.open-an-invite-on-your-host")}
        description={
          <>
            {st("pair-section.prints-a-link-and-a-qr-code")}
            <Command
              command="doriface-host mesh pair"
              label={st("pair-section.copy-the-command-that-opens-an-invite")}
            />
          </>
        }
        control={null}
      />
      <SettingRow
        title={st("pair-section.join-from-the-other-computer")}
        description={
          <>
            {st("pair-section.run-this-there-with-the-link-or")}
            <Command
              command="doriface-host mesh join <link or code>"
              label={st("pair-section.copy-the-command-that-joins-a-mesh")}
            />
          </>
        }
        control={null}
      />
      <SettingRow
        title={st("pair-section.a-phone-that-uses-one-host-only")}
        description={
          <>
            {st("pair-section.a-phone-without-a-mesh-pairs-with")}
            <Command command="doriface-host pair" label={st("pair-section.copy-the-command-that-pairs-a-phone")} />
          </>
        }
        control={null}
      />
    </div>
  );
}
