import { useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import type { CardBody } from "@doriface/mesh";
import { meshRevokeCommand, type MeshMemberStatus } from "@doriface/protocol";
import { SettingRow } from "@doriface/ui";
import { Command } from "../mesh/mesh-rows.tsx";
import { formatAge } from "../workspace/model.ts";
import { Subgroup } from "./settings-layout.tsx";

export function RevokeCommand({ name }: { readonly name: string }) {
  const st = useSettingsExtraT();
  const command = meshRevokeCommand(name);
  return command === undefined ? null : (
    <Command command={command} label={st("browser-members.copy-the-command-that-removes", { name: name })} />
  );
}

/** Session times belong to one reporting machine; signed membership supplies the names and identities. */
export function BrowserMemberList({
  clients,
  self,
  observer,
  observations,
  readmissions,
  now,
}: {
  /** `signPub` marks this browser's own entry; the owner's mesh panel lists clients from status, which has none. */
  readonly clients: readonly (Pick<CardBody, "hostId" | "name"> & { readonly signPub?: string })[];
  readonly self: string | undefined;
  readonly observer: string | undefined;
  readonly observations: readonly Pick<MeshMemberStatus, "hostId" | "lastSessionAt">[] | undefined;
  readonly now: number;
  readonly readmissions?: readonly { readonly signPub: string; readonly at: number }[] | undefined;
}) {
  const st = useSettingsExtraT();
  return (
    <Subgroup id="browser-members" title={st("browser-members.browsers-and-phones")}>
      {clients.map((client) => {
        const restored = readmissions?.find((entry) => entry.signPub === client.signPub)?.at;
        const at = observations?.find((member) => member.hostId === client.hostId)?.lastSessionAt;
        const age = at === undefined ? undefined : formatAge(at, now);
        const time =
          age === undefined
            ? st("browser-members.not-recorded")
            : age === "<1m"
              ? st("browser-members.just-now")
              : st("browser-members.ago", { age: age });
        const report =
          observer === undefined || observations === undefined
            ? st("browser-members.last-session-unavailable")
            : st("browser-members.last-session-on", { observer: observer, time: time });
        return (
          <SettingRow
            key={client.hostId}
            title={`${client.name}${client.signPub !== undefined && client.signPub === self ? st("browser-members.this-browser") : ""}`}
            description={
              <>
                <span className="block">{report}</span>
                {restored === undefined ? null : (
                  <span className="block">
                    {st("browser-members.readmitted-at")}{" "}
                    <time dateTime={new Date(restored).toISOString()}>{new Date(restored).toLocaleString()}</time>.
                  </span>
                )}
                <RevokeCommand name={client.name} />
              </>
            }
            control={null}
          />
        );
      })}
    </Subgroup>
  );
}
