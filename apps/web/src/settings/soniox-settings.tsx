import { settingsExtraT, useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import { Badge, Notice } from "@doriface/ui";
import { useState } from "react";
import { useConnectionSettings } from "../connection/store.ts";
import { type Admission, admissionText, useAdmission } from "../mesh/admission.ts";
import { type MeshVaultSnapshot, SONIOX_DEFAULTS, SONIOX_ENTRY } from "../vault/mesh-vault.ts";
import { useMeshVault } from "../vault/use-mesh-vault.ts";
import { LinkRow, Subgroup } from "./settings-layout.tsx";
import { SonioxKeySheet } from "./soniox-key-sheet.tsx";

function apiKeyDescription(snapshot: MeshVaultSnapshot, admission: Admission | undefined): string {
  switch (snapshot.phase) {
    case "joining":
      return admissionText(admission);
    case "offline":
      return settingsExtraT("soniox-settings.connect-to-one-of-your-machines-to");
    case "loading":
      return settingsExtraT("soniox-settings.opening-the-mesh-vault");
    case "failed":
      return snapshot.message ?? settingsExtraT("soniox-settings.could-not-open-the-mesh-vault");
    case "ready":
      switch (snapshot.soniox.kind) {
        case "none":
          return settingsExtraT("soniox-settings.not-set-stored-encrypted-in-your-mesh");
        case "locked":
          return settingsExtraT("soniox-settings.in-the-mesh-vault-opens-when-another");
        case "rolled-back":
          return settingsExtraT("soniox-settings.this-machine-handed-over-an-older-copy");
        case "saved":
          return snapshot.soniox.openers === 1
            ? settingsExtraT("soniox-settings.in-the-mesh-vault-1-device-can")
            : settingsExtraT("soniox-settings.in-the-mesh-vault-devices-can-open", {
                openers: snapshot.soniox.openers,
              });
      }
  }
}

const mono = (text: string) => <span className="font-mono [overflow-wrap:anywhere]">{text}</span>;

/**
 * The Soniox group of Settings > Voice input (mockup P6): the key's place in the mesh vault, the model, the Base URL and
 * the vault entry, each opening the key sheet. The key itself is never on screen, only where it is and who can open it.
 */
export function SonioxSettings() {
  const st = useSettingsExtraT();
  const snapshot = useMeshVault();
  const admission = useAdmission(useConnectionSettings().hostId);
  const [sheetOpen, setSheetOpen] = useState(false);

  const saved = snapshot.soniox.kind === "saved" ? snapshot.soniox : null;
  const model = saved === null ? SONIOX_DEFAULTS.model : saved.model;
  const baseUrl = saved === null ? SONIOX_DEFAULTS.baseUrl : saved.baseUrl;
  const closed = snapshot.phase !== "ready";
  const open = () => setSheetOpen(true);

  return (
    <Subgroup title="Soniox" id="voice-soniox">
      <LinkRow
        title={st("soniox-settings.api-key")}
        detail={apiKeyDescription(snapshot, admission)}
        accessory={
          saved === null ? undefined : <Badge className="shrink-0 rounded-full bg-brand/15 px-2 text-brand">E2E</Badge>
        }
        disabled={closed}
        onClick={open}
      />
      {saved !== null && saved.replace ? (
        <Notice tone="warning" title={st("soniox-settings.replace-this-soniox-key")} className="my-2">
          {st("soniox-settings.a-device-that-could-open-this-key")}
        </Notice>
      ) : null}
      <LinkRow title={st("soniox-settings.model")} detail={mono(model)} disabled={closed} onClick={open} />
      <LinkRow title={st("soniox-settings.base-url")} detail={mono(baseUrl)} disabled={closed} onClick={open} />
      <LinkRow
        title={st("soniox-settings.vault-entry")}
        detail={saved === null ? st("soniox-settings.not-set") : mono(`mesh://${SONIOX_ENTRY} · rev ${saved.rev}`)}
        disabled={closed}
        onClick={open}
      />
      <SonioxKeySheet open={sheetOpen} onOpenChange={setSheetOpen} />
    </Subgroup>
  );
}
