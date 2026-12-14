import { useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import type { HcConnection } from "@doriface/client";
import { Button, Dialog, Notice, SettingRow, cn, fieldLabelClass } from "@doriface/ui";
import { useState } from "react";
import type { MemberEntry } from "../connection/mesh-connections.ts";
import { useMeshMembers } from "../connection/store.ts";
import { carryInvite } from "../pair/invite-handoff.ts";
import { useJoinOffer } from "../workspace/join-command.ts";
import { sortedMachines } from "./mesh-device.tsx";
import { LeaveMeshDialog } from "./membership-device.tsx";
import { MeshBody } from "./mesh-section.tsx";

export const onlineInviters = (entries: readonly MemberEntry[]) =>
  sortedMachines(entries).filter((entry) => entry.state.phase === "open");

export function InviteMachineChoice({
  entries,
  selected,
  onSelect,
}: {
  readonly entries: readonly MemberEntry[];
  readonly selected: string;
  readonly onSelect: (hostId: string) => void;
}) {
  const st = useSettingsExtraT();
  const entry = entries.find((candidate) => candidate.target.hostId === selected);
  return (
    <div className="flex flex-col gap-2">
      <p>{st("browser-invite.the-invite-is-opened-on", { value1: entry?.target.hostName ?? selected })}</p>
      <label className={cn("flex flex-col gap-1", fieldLabelClass)}>
        {st("browser-invite.machine-that-opens-the-invite")}
        <select
          className="h-(--control) rounded-md border border-border bg-background px-2 text-base text-foreground"
          value={selected}
          onChange={(event) => onSelect(event.target.value)}
        >
          {entries.map(({ target }) => (
            <option key={target.hostId} value={target.hostId}>
              {target.hostName || target.hostId}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function InviteAnswer({ connection }: { readonly connection: HcConnection }) {
  const st = useSettingsExtraT();
  const offer = useJoinOffer(connection, true, true);
  const [copied, setCopied] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [leaving, setLeaving] = useState(false);
  const [keep, setKeep] = useState(false);
  const copy = async (link: string): Promise<void> => {
    try {
      await carryInvite(link);
      setCopied(true);
      setFailure(undefined);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    }
  };
  if (offer.phase === "asking") return <p role="status">{st("browser-invite.opening-the-invite")}</p>;
  if (offer.phase === "failed")
    return (
      <Notice title={st("browser-invite.could-not-open-an-invite")} tone="error">
        {offer.reason}
      </Notice>
    );
  if (offer.phase === "expired")
    return <Notice title={st("browser-invite.this-invite-expired")}>{st("browser-invite.open-another-invite")}</Notice>;
  if (offer.phase === "joined")
    return (
      <div className="flex flex-col gap-3">
        <p role="status">{st("browser-invite.the-home-screen-app-joined-remove-this")}</p>
        {!keep ? (
          <>
            <div className="flex gap-2">
              <Button variant="primary" onClick={() => setLeaving(true)}>
                {st("browser-invite.remove")}
              </Button>
              <Button onClick={() => setKeep(true)}>{st("browser-invite.keep")}</Button>
            </div>
            <p className="text-prose text-muted-foreground">
              {st("browser-invite.keeping-this-tab-leaves-one-more-member")}
            </p>
            <LeaveMeshDialog open={leaving} close={() => setLeaving(false)} />
          </>
        ) : null}
      </div>
    );
  return (
    <div className="flex flex-col gap-3">
      <Button render={<a href={offer.link} target="_blank" rel="noreferrer" />}>
        {st("browser-invite.open-invite")}
      </Button>
      <Button onClick={() => void copy(offer.link)}>
        {copied ? st("browser-invite.copied-invite") : st("browser-invite.copy-invite")}
      </Button>
      {failure === undefined ? null : (
        <Notice title={st("browser-invite.could-not-copy-the-invite")} tone="error">
          {failure}
        </Notice>
      )}
      <p>{st("browser-invite.copy-the-invite-then-in-safari-tap")}</p>
      <MeshBody connection={connection} attentionOnly />
    </div>
  );
}

/** The home-screen app joins as its own member: Safari's tab opens the invite and approves it (#2939: the only use left). */
export function BrowserInvite() {
  const st = useSettingsExtraT();
  const entries = useMeshMembers();
  const online = onlineInviters(entries);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string>();
  const selected = online.find((entry) => entry.target.hostId === chosen) ?? online[0];
  const title = st("browser-invite.join-in-the-home-screen-app");
  return (
    <>
      <SettingRow
        title={title}
        description={st("browser-invite.the-home-screen-app-joins-as-its")}
        control={
          <Button disabled={online.length === 0} onClick={() => setOpen(true)}>
            {title}
          </Button>
        }
      />
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={title}
        description={st("browser-invite.a-single-use-invite-confirmed-on-both")}
      >
        {open && selected !== undefined && selected.state.phase === "open" ? (
          <div className="flex flex-col gap-4">
            <InviteMachineChoice entries={online} selected={selected.target.hostId} onSelect={setChosen} />
            <InviteAnswer key={selected.target.hostId} connection={selected.state.connection} />
          </div>
        ) : (
          <p>{st("browser-invite.no-machine-is-online-to-open-an")}</p>
        )}
      </Dialog>
    </>
  );
}
