import { FolderOpen, GitBranch, MonitorSmartphone, SquareTerminal } from "lucide-react";
import { useWorkspaceT, workspaceT } from "../i18n/catalogs/workspace.ts";
import { BottomBar, type BottomTab } from "./phone-bottom-bar.tsx";

export type SpaceTab = "terminals" | "files" | "changes" | "devices";

const REST: readonly BottomTab<SpaceTab>[] = [
  {
    value: "files",
    get label() {
      return workspaceT("paneKinds.files");
    },
    icon: <FolderOpen />,
  },
  {
    value: "changes",
    get label() {
      return workspaceT("paneKinds.changes");
    },
    icon: <GitBranch />,
  },
  {
    value: "devices",
    get label() {
      return workspaceT("newTabMenu.devicesTab");
    },
    icon: <MonitorSmartphone />,
  },
];

/**
 * Inside a space on a phone, the inspector becomes this bottom bar: Terminals (the space's tabs), Files, Changes and
 * Devices, all four always there (design screens 9 and 10). The lists' own bar (Agents, Spaces, Devices) is the level above
 * it: a screen shows one bar or the other, never both.
 */
export function SpaceTabBar({
  current,
  onTab,
  needsYou,
}: {
  readonly current: SpaceTab;
  readonly onTab: (tab: SpaceTab) => void;
  /** How many agents need the person: a dot on Terminals, and its name says how many. */
  readonly needsYou: number;
}) {
  const tWorkspace = useWorkspaceT();
  const terminals: BottomTab<SpaceTab> = {
    value: "terminals",
    label: tWorkspace("spaceTabBar.terminalsTab"),
    icon: <SquareTerminal />,
    name:
      needsYou > 0
        ? needsYou === 1
          ? tWorkspace("attention.terminalsOne", { count: needsYou })
          : tWorkspace("attention.terminalsMany", { count: needsYou })
        : undefined,
    mark:
      needsYou > 0 ? (
        <span data-tab-needs-you className="absolute top-0 right-1.5 size-2 rounded-full bg-status-blocked" />
      ) : undefined,
  };
  return (
    <BottomBar
      label={tWorkspace("spaceTabBar.currentSpaceLabel")}
      current={current}
      onTab={onTab}
      tabs={[terminals, ...REST]}
    />
  );
}
