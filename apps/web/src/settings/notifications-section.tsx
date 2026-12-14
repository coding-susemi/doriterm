import { settingsExtraT, useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import type { HcConnection } from "@doriface/client";
import { NOTICE_EVENTS, type NoticeEvent, type PushPrefs, type Terminal } from "@doriface/protocol";
import { Button, Notice, SettingRow, Switch } from "@doriface/ui";
import { useEffect, useSyncExternalStore } from "react";
import { useConnection } from "../connection/store.ts";
import { type DesktopNotices, desktopNotices } from "../push/desktop-notices.ts";
import { pushSettings, type PushView } from "../push/push-settings.ts";
import { idOfMachine } from "../workspace/model.ts";
import { useMachines } from "../workspace/use-machines.ts";
import { noticeControls } from "./notice-controls.ts";
import { Subgroup, sectionStackClass } from "./settings-layout.tsx";

const NO_TERMINALS: readonly Terminal[] = [];

function getEventRows(): Readonly<Record<NoticeEvent, { readonly title: string; readonly description: string }>> {
  return {
    input: {
      title: settingsExtraT("notifications-section.an-agent-asks-for-input"),
      description: settingsExtraT("notifications-section.it-stopped-to-ask-you-something"),
    },
    permission: {
      title: settingsExtraT("notifications-section.an-agent-asks-for-permission"),
      description: settingsExtraT("notifications-section.with-allow-and-deny-on-the-notification"),
    },
    done: {
      title: settingsExtraT("notifications-section.an-agent-finishes-its-turn"),
      description: settingsExtraT("notifications-section.it-is-done-and-waiting-for-what"),
    },
    error: {
      title: settingsExtraT("notifications-section.an-agent-stops-with-an-error"),
      description: settingsExtraT("notifications-section.its-turn-ended-in-an-error"),
    },
  };
}

function getUnsupported(): Readonly<
  Record<Exclude<PushView["support"], "supported">, { title: string; body: string }>
> {
  return {
    "install-first": {
      title: settingsExtraT("notifications-section.add-doriterm-to-your-home-screen-first"),
      body: settingsExtraT("notifications-section.on-iphone-and-ipad-notifications-work-in"),
    },
    "desktop-app": {
      title: settingsExtraT("notifications-section.this-computer-cannot-show-notifications"),
      body: settingsExtraT("notifications-section.doriterm-found-no-notification-service-on-this"),
    },
    unsupported: {
      title: settingsExtraT("notifications-section.this-browser-cannot-show-notifications-from-doriterm"),
      body: settingsExtraT("notifications-section.open-doriterm-in-a-current-chrome-edge"),
    },
  };
}

/** Web push or, in the desktop app, its native notifications: one Settings section drives either. */
type NoticeSettings = Pick<DesktopNotices, "subscribe" | "view" | "load" | "turnOn" | "turnOff" | "setPrefs" | "test">;
const settings: NoticeSettings = desktopNotices ?? pushSettings;
const desktop = desktopNotices !== null;

function getRemedy() {
  return settingsExtraT("notifications-section.allow-doriterm-in-your-system-s-notification");
}

/** The agents in a wanted state as the feed last told, kept live: the trigger announces changes, never a state already held. */
function waitingText(view: PushView): string {
  if (view.waiting === null) return "";
  if (view.waiting === 0) return settingsExtraT("notifications-section.no-agent-is-waiting-right-now-you");
  const agents =
    view.waiting === 1
      ? settingsExtraT("notifications-section.1-agent-is")
      : settingsExtraT("notifications-section.agents-are", { waiting: view.waiting });
  return settingsExtraT("notifications-section.already-waiting-and-will-not-be-announced", { agents: agents });
}

function desktopStatusText(view: PushView): string {
  if (view.permission === "denied")
    return settingsExtraT("notifications-section.blocked-by-this-computer-it-does-not", { REMEDY: getRemedy() });
  if (!view.on) {
    return view.permission === "default"
      ? settingsExtraT("notifications-section.hear-when-an-agent-asks-for-input")
      : settingsExtraT("notifications-section.hear-when-an-agent-asks-for-input-2");
  }
  const shown =
    view.permission === "granted"
      ? settingsExtraT("notifications-section.on-this-computer-allows-doriterm-s-notifications")
      : view.permission === "default"
        ? settingsExtraT("notifications-section.on-this-computer-asks-whether-to-allow")
        : settingsExtraT("notifications-section.on-this-computer-decides-whether-doriterm-s", {
            value1: getRemedy().charAt(0).toLowerCase(),
            value2: getRemedy().slice(1),
          });
  return shown + waitingText(view);
}

function statusText(view: PushView): string {
  if (desktop) return desktopStatusText(view);
  if (view.on) return settingsExtraT("notifications-section.on-you-hear-about-agents-even-with");
  if (view.permission === "denied") {
    return settingsExtraT("notifications-section.blocked-for-this-site-allow-notifications-in");
  }
  return settingsExtraT("notifications-section.hear-when-an-agent-asks-for-input-3");
}

function MachineMutes({
  connection,
  prefs,
  disabled,
}: {
  readonly connection: HcConnection;
  readonly prefs: PushPrefs;
  readonly disabled: boolean;
}) {
  const st = useSettingsExtraT();
  const { views } = useMachines(connection, NO_TERMINALS);
  const machines = [
    { id: idOfMachine(undefined), name: connection.hello.core.name },
    ...views.map((view) => ({ id: idOfMachine(view.name), name: view.name })),
  ];
  const setMuted = (id: string, heard: boolean): void => {
    const muted = heard ? prefs.muted.filter((entry) => entry !== id) : [...prefs.muted, id];
    void settings.setPrefs({ ...prefs, muted });
  };
  return (
    <ul aria-label={st("notifications-section.machines")} className="flex flex-col">
      {machines.map((machine) => (
        <li key={machine.id}>
          <SettingRow
            inline
            title={
              <span className="block truncate" title={machine.name}>
                {machine.name}
              </span>
            }
            control={
              <Switch
                aria-label={st("notifications-section.notifications-from", { name: machine.name })}
                data-push-machine={machine.id}
                disabled={disabled}
                checked={!prefs.muted.includes(machine.id)}
                onCheckedChange={(heard) => setMuted(machine.id, heard)}
              />
            }
          />
        </li>
      ))}
    </ul>
  );
}

/** Settings > Notifications: the permission is asked for only from Turn on. */
export function NotificationsSection() {
  const st = useSettingsExtraT();
  const view = useSyncExternalStore(settings.subscribe, () => settings.view);
  const state = useConnection();
  useEffect(() => {
    void settings.load();
  }, []);
  if (view.support !== "supported") {
    const reason = getUnsupported()[view.support];
    return (
      <div data-push-state={view.support}>
        <Notice tone="info" title={reason.title}>
          {reason.body}
        </Notice>
      </div>
    );
  }
  const blocked = view.permission === "denied";
  const controls = noticeControls(view, desktop);
  const off = !controls.editable;
  const setEvent = (event: NoticeEvent, on: boolean): void =>
    void settings.setPrefs({ ...view.prefs, events: { ...view.prefs.events, [event]: on } });
  return (
    <div className={sectionStackClass} data-push-state={blocked ? "blocked" : view.on ? "on" : "off"}>
      <div className="flex flex-col">
        <SettingRow
          title={st("notifications-section.notifications-on-this-device")}
          description={statusText(view)}
          control={
            <div className="flex gap-2">
              {controls.actions.map((action) =>
                action === "check-again" ? (
                  <Button
                    key={action}
                    loading={controls.running === action}
                    disabled={view.busy !== null}
                    onClick={() => void settings.load()}
                  >
                    {st("notifications-section.check-again")}
                  </Button>
                ) : action === "turn-off" ? (
                  <Button
                    key={action}
                    loading={controls.running === action}
                    disabled={view.busy !== null}
                    onClick={() => void settings.turnOff()}
                  >
                    {st("notifications-section.turn-off")}
                  </Button>
                ) : (
                  <Button
                    key={action}
                    variant="primary"
                    loading={controls.running === action}
                    disabled={controls.turnOnDisabled}
                    onClick={() => void settings.turnOn()}
                  >
                    {st("notifications-section.turn-on")}
                  </Button>
                ),
              )}
            </div>
          }
        />
        <SettingRow
          title={st("notifications-section.send-a-test-notification")}
          description={
            view.tested
              ? st("notifications-section.sent-it-should-appear-in-a-moment")
              : desktop
                ? st("notifications-section.runs-the-checks-an-agent-s-notification")
                : st("notifications-section.checks-that-this-device-gets-them")
          }
          control={
            <Button disabled={off} loading={controls.running === "test"} onClick={() => void settings.test()}>
              {st("notifications-section.send-test")}
            </Button>
          }
        />
      </div>
      {view.error === null ? null : (
        <Notice tone="error" title={st("notifications-section.notifications")}>
          {view.error}
        </Notice>
      )}
      {view.retry === null ? null : (
        <Notice tone="warning" title={st("notifications-section.following-the-agents-again")}>
          {st("notifications-section.could-not-follow-the-agents-trying-again", {
            reason: view.retry.reason,
            value2: Math.ceil(view.retry.inMs / 1000),
          })}
        </Notice>
      )}
      <Subgroup id="push-events" title={st("notifications-section.notify-me-when")}>
        {NOTICE_EVENTS.map((event) => (
          <SettingRow
            key={event}
            inline
            title={getEventRows()[event].title}
            description={getEventRows()[event].description}
            control={
              <Switch
                aria-label={getEventRows()[event].title}
                data-push-event={event}
                disabled={off}
                checked={view.prefs.events[event]}
                onCheckedChange={(on) => setEvent(event, on)}
              />
            }
          />
        ))}
      </Subgroup>
      {state.phase === "open" ? (
        <Subgroup id="push-machines" title={st("notifications-section.from-these-machines")}>
          <MachineMutes connection={state.connection} prefs={view.prefs} disabled={off} />
        </Subgroup>
      ) : null}
      <p className="text-prose text-pretty text-muted-foreground">
        {desktop
          ? st("notifications-section.a-notification-carries-no-command-or-output")
          : st("notifications-section.a-notification-carries-no-command-or-output-2")}
      </p>
    </div>
  );
}
