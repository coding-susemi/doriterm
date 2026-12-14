import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import { desktopMcp } from "../desktop/mcp-bridge.ts";
import { useWebT } from "../i18n/index.ts";
import { AppearanceSection } from "./appearance-section.tsx";
import { BrowserMcpSection, browserMcpOffered } from "./browser-mcp-section.tsx";
import { ConnectionSection } from "./connection-section.tsx";
import { DeviceSection } from "./device-section.tsx";
import { DevicesSection } from "./devices-section.tsx";
import { KeybindingsSection } from "./keybindings-section.tsx";
import { LinksSection } from "./links-section.tsx";
import { KeyboardSection } from "./keyboard-section.tsx";
import { MachinesSection } from "./machines-section.tsx";
import { McpSection } from "./mcp-section.tsx";
import { MembersSection } from "./members-section.tsx";
import { MeshSection } from "./mesh-section.tsx";
import { NotificationsSection } from "./notifications-section.tsx";
import { PairSection } from "./pair-section.tsx";
import { PrivacySection } from "./privacy-section.tsx";
import { RelayUsageSection } from "./relay-usage-section.tsx";
import { SectionHeader, SettingsCard } from "./settings-layout.tsx";
import { CONNECT_GROUP, type SectionId } from "./settings-sections.tsx";
import { TerminalSection } from "./terminal-section.tsx";
import { VoiceSection } from "./voice-section.tsx";

/**
 * One group of a section: its caption, then its rows on a card. A group named as its section (`named`) has no caption on
 * a phone, whose page already has that name as its title (`h1`): one heading, not two of the same name.
 */
export function Group({
  title,
  id,
  named = false,
  children,
}: {
  readonly title: string;
  readonly id?: string;
  readonly named?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <section className="flex flex-col">
      <div className={cn(named && "max-md:hidden")}>
        <SectionHeader title={title} {...(id === undefined ? {} : { id })} />
      </div>
      <SettingsCard>{children}</SettingsCard>
    </section>
  );
}

/** One sentence under the title, in the words the navigation uses: what this screen is about and nothing else. */
function Lead({ children }: { readonly children: ReactNode }) {
  return (
    <p className="max-w-measure px-(--settings-caption-inset) text-(length:--settings-row-detail) leading-5 text-pretty text-muted-foreground">
      {children}
    </p>
  );
}

/** The groups of one section, as both the phone's section page and the wide layout's form draw them. */
export function SectionBody({
  section,
  joinedBrowser,
}: {
  readonly section: SectionId;
  readonly joinedBrowser: boolean;
}) {
  const t = useWebT();
  switch (section) {
    case "device":
      return (
        <>
          {joinedBrowser ? (
            <Lead>{t("settings.body.deviceLeadJoined")}</Lead>
          ) : (
            <Lead>{t("settings.body.deviceLead")}</Lead>
          )}
          <Group title={joinedBrowser ? t("settings.body.thisMember") : t("settings.body.host")}>
            <DevicesSection />
          </Group>
          <Group title={t("settings.section.device")}>
            <DeviceSection />
          </Group>
          {!joinedBrowser && desktopMcp() !== null ? (
            <Group title={t("settings.body.mcp")}>
              <McpSection />
            </Group>
          ) : null}
          {browserMcpOffered({ joinedBrowser, desktop: desktopMcp() !== null }) ? (
            <Group title={t("settings.body.mcp")}>
              <BrowserMcpSection />
            </Group>
          ) : null}
          {!joinedBrowser ? (
            <Group title={t("settings.body.advancedConnection")}>
              <ConnectionSection />
            </Group>
          ) : null}
        </>
      );
    case "machines":
      return (
        <>
          {joinedBrowser ? (
            <Lead>{t("settings.body.machinesLeadJoined")}</Lead>
          ) : (
            <Lead>{t("settings.body.machinesLead")}</Lead>
          )}
          <Group title={t("settings.section.machines")} named>
            {!joinedBrowser ? <MembersSection /> : null}
            <MachinesSection />
            {/* What a row's state means sits under the rows, where a reader meets it: on a phone the list leads (#1007). */}
            {!joinedBrowser ? (
              <p className="max-w-measure py-3 text-(length:--settings-row-detail) leading-5 text-pretty text-muted-foreground">
                {t("settings.body.machinesNote")}
              </p>
            ) : null}
          </Group>
          {/* Connect a device (above, under the rows) is the way in; these are the same steps by hand (#2939). */}
          <Group title={t("settings.body.fromTerminal")} id={CONNECT_GROUP}>
            <p className="py-3 text-(length:--settings-row-detail) leading-5 text-pretty text-muted-foreground">
              {t("settings.body.fromTerminalLead")}
            </p>
            <PairSection />
          </Group>
          <Group title={t("settings.body.inMesh")}>
            <MeshSection attentionOnly={joinedBrowser} />
          </Group>
          {!joinedBrowser ? (
            <Group title={t("settings.body.relayUsage")}>
              <RelayUsageSection />
            </Group>
          ) : null}
        </>
      );
    case "terminal":
      return (
        <Group title={t("settings.section.terminal")} named>
          <TerminalSection />
        </Group>
      );
    case "keyboard":
      // The section draws its own heading, because the heading row carries Edit and Done.
      return <KeyboardSection />;
    case "links":
      return (
        <Group title={t("settings.section.links")} named>
          <LinksSection />
        </Group>
      );
    case "notifications":
      return (
        <Group title={t("settings.section.notifications")} named>
          <NotificationsSection />
        </Group>
      );
    case "privacy":
      return <PrivacySection />;
    case "appearance":
      return (
        <Group title={t("settings.section.appearance")} named>
          <AppearanceSection />
        </Group>
      );
    case "keybindings":
      return (
        <Group title={t("settings.section.keybindings")} named>
          <KeybindingsSection />
        </Group>
      );
    case "voice":
      // The section draws its own captions and groups, as mockup P6 lays them out.
      return <VoiceSection />;
  }
}
