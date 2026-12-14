import { settingsExtraT, useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import { MachinesListError } from "../workspace/machines-list-error.tsx";
import type { HcConnection } from "@doriface/client";
import type { MachineView, Terminal } from "@doriface/protocol";
import { Button, Notice, SettingRow, cn } from "@doriface/ui";
import { Monitor, Plus, Server } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useConnection } from "../connection/store.ts";
import { ConnectDeviceSheet } from "../workspace/connect-device-dialog.tsx";
import { machineCause } from "../workspace/machine-cause.ts";
import { RemoveMachineButton, removable } from "../workspace/remove-machine.tsx";
import { RetryButton } from "../workspace/retry-button.tsx";
import { formatAge } from "../workspace/model.ts";
import { useMachines } from "../workspace/use-machines.ts";
import { useNow } from "../workspace/use-now.ts";
import { desktopBridge } from "../desktop/bridge.ts";
import { useConnectionSettings } from "../connection/store.ts";
import { useBrowserMembership } from "../mesh/membership-state.ts";
import { MembershipMachines } from "./membership-device.tsx";
import { AgentSkill, type SkillParts } from "./agent-skill-line.tsx";
import { AGENT_SKILL_ROW } from "./setting-rows.ts";

const NO_TERMINALS: readonly Terminal[] = [];

function getStateWords(): Readonly<Record<string, string>> {
  return {
    connected: settingsExtraT("machines-section.connected"),
    reconnecting: settingsExtraT("machines-section.reconnecting"),
    connecting: settingsExtraT("machines-section.connecting"),
    needs_login: settingsExtraT("machines-section.needs-a-login"),
    unreachable: settingsExtraT("machines-section.offline"),
  };
}

function title(icon: ReactNode, name: string) {
  return (
    <span className="flex min-w-0 items-center gap-2 [&_svg:not([data-slot=spinner])]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
      {icon}
      <span title={name} className="truncate">
        {name}
      </span>
    </span>
  );
}

function lastSeen(view: MachineView, now: number): string | undefined {
  if (view.state === "connected" || view.since_ms === undefined || view.since_ms === null) return undefined;
  const age = formatAge(view.since_ms, now);
  return age === "<1m"
    ? settingsExtraT("machines-section.last-seen-just-now")
    : settingsExtraT("machines-section.last-seen-ago", { age: age });
}

/** States that need the person: they get the attention hue and Try again; connecting is a routine redial. */
const PROBLEMS = new Set(["unreachable", "needs_login"]);

export interface AddedMachineProps {
  readonly view: MachineView;
  readonly now: number;
  readonly onRetry: () => Promise<void>;
  /** Removes it; offered for a machine added by hand, never a mesh member (#2456). */
  readonly onRemove: (machine: string) => Promise<void>;
  /** Its agent skill line and Install or Update, while it is connected. */
  readonly skill?: SkillParts;
}

export function AddedMachine({ view, now, onRetry, onRemove, skill }: AddedMachineProps) {
  const st = useSettingsExtraT();
  const cause = machineCause(view);
  const seen = lastSeen(view, now);
  const word = getStateWords()[view.state] ?? st("machines-section.not-connected");
  const problem = PROBLEMS.has(view.state);
  const retry = problem && cause?.retryless !== true;
  const remove = removable(view);
  return (
    <li>
      <SettingRow
        className="border-b-0"
        title={title(<Server aria-hidden />, view.name)}
        description={
          <>
            <span className={cn(problem && "text-status-blocked-text")}>{word}</span>
            {seen === undefined ? null : ` · ${seen}`}
            {cause === undefined ? null : <span className="block">{cause.detail}</span>}
            {skill?.line}
          </>
        }
        control={
          retry || remove || skill?.action ? (
            <span className="flex flex-wrap justify-end gap-2">
              {skill?.action}
              {retry ? <RetryButton onRetry={onRetry} /> : null}
              {remove ? <RemoveMachineButton name={view.name} onRemove={onRemove} /> : null}
            </span>
          ) : null
        }
      />
    </li>
  );
}

function MachineRows({ connection, onAdd }: { readonly connection: HcConnection; readonly onAdd: () => void }) {
  const st = useSettingsExtraT();
  const settings = useConnectionSettings();
  const ownComputer = desktopBridge() !== null && settings.mode === "loopback";
  const { views, retry, remove, listError } = useMachines(connection, NO_TERMINALS);
  const now = useNow();
  return (
    <div className="flex flex-col gap-3">
      <ul aria-label={st("machines-section.machines")} className="flex flex-col divide-y divide-border">
        <AgentSkill connection={connection} machine={undefined} name={connection.hello.core.name}>
          {(skill) => (
            <li>
              <SettingRow
                id={AGENT_SKILL_ROW}
                className="border-b-0"
                title={title(<Monitor aria-hidden />, connection.hello.core.name)}
                description={
                  <>
                    {ownComputer ? st("machines-section.this-machine") : st("machines-section.online-relay")}
                    {skill.line}
                  </>
                }
                control={skill.action}
              />
            </li>
          )}
        </AgentSkill>
        {views.map((view) => (
          <AgentSkill
            key={view.id}
            connection={view.state === "connected" ? connection : null}
            machine={view.name}
            name={view.name}
          >
            {(skill) => (
              <AddedMachine view={view} now={now} onRetry={() => retry(view.name)} onRemove={remove} skill={skill} />
            )}
          </AgentSkill>
        ))}
      </ul>
      {listError === undefined ? null : <MachinesListError cause={listError} />}
      <div>
        <Button onClick={onAdd}>
          <Plus aria-hidden />
          {st("machines-section.connect-a-device")}
        </Button>
      </div>
    </div>
  );
}

/** Every machine this host reaches, this one first: its state, and when it was last seen and why when it is offline. */
export function MachinesSection() {
  const st = useSettingsExtraT();
  const state = useConnection();
  const mesh = useBrowserMembership();
  const [inviter, setInviter] = useState<HcConnection | null>(null);
  const connection = state.phase === "open" ? state.connection : null;
  const offerConnection = connection?.hello.core.id === inviter?.hello.core.id ? connection : inviter;
  return (
    <>
      {mesh.phase !== "empty" ? (
        <MembershipMachines />
      ) : connection === null ? (
        <Notice tone="info" title={st("machines-section.not-connected")}>
          {st("machines-section.connect-to-your-host-to-see-its")}
        </Notice>
      ) : (
        <MachineRows connection={connection} onAdd={() => setInviter(connection)} />
      )}
      {/* Accepting the invite can replace the machine list before the dialog reads the join receipt. */}
      {offerConnection !== null && mesh.phase !== "removed" ? (
        <ConnectDeviceSheet connection={offerConnection} onClose={() => setInviter(null)} />
      ) : null}
    </>
  );
}
