import { settingsExtraT, useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import { SegmentedControl, SettingRow } from "@doriface/ui";
import { desktopBrowser } from "../browser/browser-bridge.ts";
import { desktopBridge } from "../desktop/bridge.ts";
import {
  LINK_KINDS,
  linkTargetStore,
  targetLabel,
  targetsFor,
  usableTarget,
  useLinkTargets,
  type LinkKind,
  type LinkTarget,
} from "../links/link-targets.ts";

function getKindText(): Readonly<Record<LinkKind, { readonly title: string; readonly description: string }>> {
  return {
    web: {
      title: settingsExtraT("links-section.web-links"),
      description: settingsExtraT("links-section.http-and-https-links-a-terminal-prints"),
    },
    email: {
      title: settingsExtraT("links-section.email-addresses"),
      description: settingsExtraT("links-section.mailto-links-a-terminal-prints"),
    },
    file: {
      title: settingsExtraT("links-section.file-paths"),
      description: settingsExtraT("links-section.paths-like-home-me-report-pdf-or"),
    },
  };
}

/**
 * Where each kind of link opens on this device (#3091). A tap on a touch screen always asks, since a finger has no
 * modifier to tell opening a link from placing the cursor.
 */
export function LinksSection() {
  const st = useSettingsExtraT();
  const targets = useLinkTargets();
  const desktop = desktopBridge() !== null;
  const panes = desktopBrowser() !== null;
  return (
    <>
      {LINK_KINDS.map((kind) => (
        <SettingRow
          key={kind}
          title={getKindText()[kind].title}
          description={
            kind === "web" && panes
              ? st("links-section.add-shift-to-open-one-in-the", { value1: getKindText()[kind].description })
              : getKindText()[kind].description
          }
          control={
            <SegmentedControl<LinkTarget>
              label={st("links-section.open-in", { value1: getKindText()[kind].title })}
              options={targetsFor(kind, panes).map((value) => ({ value, label: targetLabel(kind, value, desktop) }))}
              value={usableTarget(kind, targets[kind], panes)}
              onValueChange={(target) => linkTargetStore.set(kind, target)}
            />
          }
        />
      ))}
    </>
  );
}
