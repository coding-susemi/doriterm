import type { DashboardStateV1 } from "@doriface/protocol/panels";
import { use, useEffect, useEffectEvent, useMemo, useRef, useSyncExternalStore } from "react";
import { maintainDashboardStream } from "../connection/dashboard-lifecycle.ts";
import { loopbackDashboardSourcesUrl } from "../connection/dashboard-noise.ts";
import { DashboardStreamClient } from "../connection/dashboard-stream.ts";
import { isConfigured, type ConnectionSettings } from "../connection/settings.ts";
import { connectionStore } from "../connection/store.ts";
import { NO_TERMINALS } from "../roster/terminals-state.ts";
import { LiveTerminalsContext } from "../workspace/use-shown.ts";

const nothing = (): (() => void) => () => undefined;

function readDialKey(): string | null {
  const { phase } = connectionStore.state;
  const s = connectionStore.settings;
  if (phase === "unconfigured" || phase === "host-failed" || !isConfigured(s)) return null;
  return JSON.stringify(
    s.mode === "loopback"
      ? [s.mode, s.loopbackUrl, s.token, s.keySlot]
      : [s.mode, s.relayUrl, s.directUrl, s.hostId, s.hostKey, s.keySlot],
  );
}

function decodeBase64UrlUtf8(encoded: string): string | null {
  if (encoded === "") return null;
  try {
    const normalized = encoded.replace(/-/gu, "+").replace(/_/gu, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
    return decoded === "" ? null : decoded;
  } catch {
    return null;
  }
}

async function ensureLoopbackSourceRegistered(
  settings: ConnectionSettings,
  preferredId: string,
  rootDir: string,
  signal: AbortSignal,
): Promise<string> {
  if (settings.mode !== "loopback") return preferredId;
  const url = loopbackDashboardSourcesUrl(settings.loopbackUrl);
  const response = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${settings.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ id: preferredId, rootDir, label: "OmO" }),
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
  });
  if (!response.ok) throw new Error(`dashboard source registration failed (${response.status})`);
  const payload: unknown = await response.json().catch(() => null);
  if (typeof payload !== "object" || payload === null) return preferredId;
  const source = Reflect.get(payload, "source");
  if (typeof source !== "object" || source === null) return preferredId;
  const id = Reflect.get(source, "id");
  return typeof id === "string" && id !== "" ? id : preferredId;
}

export function useDashboardStream(
  binding: DashboardStateV1,
  options: { readonly enabled?: boolean | undefined } = {},
): DashboardStreamClient | undefined {
  const enabled = options.enabled ?? true;
  const readDialSettings = useEffectEvent(() => connectionStore.settings);
  const dialKey = useSyncExternalStore(connectionStore.subscribe, readDialKey, () => null);
  const { sourceId, sessionId, on } = binding;
  const local = connectionStore.settings.mode === "loopback" && on === undefined;
  const live = use(LiveTerminalsContext);
  const readRootHints = (): string => {
    const terminal = (live?.state ?? NO_TERMINALS).terminals.find(
      (term) =>
        term.state === "live" && !term.address.includes("/") && term.labels["omo_session"]?.trim() === sessionId,
    );
    return `${terminal?.labels["omo_root_b64"] ?? ""}.${terminal?.labels["omo_task_root_b64"] ?? ""}`;
  };
  const rootHints = useSyncExternalStore(
    enabled && local ? (live?.subscribe ?? nothing) : nothing,
    enabled && local ? readRootHints : () => ".",
    () => ".",
  );

  const client = useMemo(() => new DashboardStreamClient(), [dialKey, sourceId, sessionId, on]);
  const mainRegistration = useRef<{ readonly key: string; readonly id: string } | null>(null);
  const taskRegistration = useRef<string | null>(null);
  const canDial = enabled && dialKey !== null && sourceId.trim() !== "" && sessionId.trim() !== "";

  useEffect(() => {
    if (!canDial) return undefined;
    const settings = readDialSettings();
    const [root = "", taskRoot = ""] = rootHints.split(".");
    const rootHint = decodeBase64UrlUtf8(root);
    const taskRootHint = decodeBase64UrlUtf8(taskRoot);
    const mainKey = JSON.stringify([dialKey, sourceId, rootHint]);
    const taskKey = JSON.stringify([dialKey, sourceId, taskRootHint]);
    return maintainDashboardStream(client, async (signal) => {
      if (
        rootHint !== null &&
        (mainRegistration.current?.key !== mainKey || client.state.lastError?.startsWith("UNREGISTERED:") === true)
      ) {
        const id = await ensureLoopbackSourceRegistered(settings, sourceId, rootHint, signal).catch(() => undefined);
        if (id !== undefined && !signal.aborted) mainRegistration.current = { key: mainKey, id };
      }
      if (taskRootHint !== null && taskRegistration.current !== taskKey && !signal.aborted) {
        const id = await ensureLoopbackSourceRegistered(settings, `${sourceId}-task`, taskRootHint, signal).catch(
          () => undefined,
        );
        if (id !== undefined && !signal.aborted) taskRegistration.current = taskKey;
      }
      if (signal.aborted) return;
      const resolved = mainRegistration.current?.key === mainKey ? mainRegistration.current.id : sourceId;
      const target = { sourceId: resolved, sessionId, selectedLeafId: "latest" };
      if (client.state.phase === "open" || client.state.phase === "resyncing") {
        client.subscribe(target);
      } else {
        await client.connect(settings, target, { signal });
      }
    });
  }, [canDial, client, dialKey, sourceId, sessionId, on, rootHints]);

  return canDial ? client : undefined;
}
