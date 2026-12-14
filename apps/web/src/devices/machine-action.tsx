import { useDevicesKeysT } from "../i18n/catalogs/devices-keys.ts";
import { Button } from "@doriface/ui";
import { useState } from "react";
import { useMachinesContext } from "../workspace/use-machines.ts";
import { useSpaceSelection } from "../workspace/space-selection.ts";
import type { MachineAction, MachineRow } from "./devices-model.ts";

/** The verb the map's detail names; a list row reads "devices.open" for every state (mockup 04) and says the rest to readers. */
const VERB = {
  open: "devices.open",
  wait: "devices.connecting",
  "sign-in": "devices.signIn",
  retry: "devices.reconnect",
} as const satisfies Record<MachineAction, string>;

/** A machine's one action, by its state: open its first space, wait, sign in to it, or try to reach it again. */
export function MachineActionButton({
  row,
  verb = false,
  variant,
}: {
  readonly row: MachineRow;
  /** Name what the action does on the button (the map's detail) rather than "devices.open" (a list row). */
  readonly verb?: boolean;
  readonly variant?: "primary";
}) {
  const t = useDevicesKeysT();
  const machines = useMachinesContext();
  const { select } = useSpaceSelection();
  const [busy, setBusy] = useState(false);
  const text = t(verb ? VERB[row.action] : "devices.open");
  const label = row.name;
  switch (row.action) {
    case "open":
      return (
        <Button
          size="sm"
          variant={variant}
          aria-label={t("devices.openNamed", { name: label })}
          onClick={() => {
            if (row.space !== undefined) select(row.space);
            else if (row.machine === null) machines.start({});
            else machines.newTerminalOn(row.machine);
          }}
        >
          {text}
        </Button>
      );
    case "wait":
      return (
        <Button size="sm" variant={variant} disabled aria-label={t("devices.openConnecting", { name: label })}>
          {text}
        </Button>
      );
    case "sign-in":
      return (
        <Button
          size="sm"
          variant={variant}
          aria-label={t("devices.openSignIn", { name: label })}
          onClick={() => machines.start({ argv: ["hc", "machine", "login", row.name] })}
        >
          {text}
        </Button>
      );
    case "retry":
      return (
        <Button
          size="sm"
          variant={variant}
          loading={busy}
          aria-label={t("devices.openRetry", { name: label })}
          onClick={() => {
            if (row.machine === null) return;
            setBusy(true);
            void machines.retry(row.machine).finally(() => setBusy(false));
          }}
        >
          {text}
        </Button>
      );
  }
}
