import type { DashboardStateV1 } from "@doriface/protocol/panels";
import { use, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { loopbackDashboardSourcesUrl } from "../connection/dashboard-noise.ts";
import { DashboardStreamClient } from "../connection/dashboard-stream.ts";
import { isConfigured, type ConnectionSettings } from "../connection/settings.ts";
import { connectionStore } from "../connection/store.ts";
import { NO_TERMINALS } from "../roster/terminals-state.ts";
import { LiveTerminalsContext } from "../workspace/use-shown.ts";

const RECONNECT_MS = 2_000;
const TRANSIENT_SUBSCRIBE_RETRY_MS = 750;
const nothing = (): (() => void) => () => undefined;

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
    signal,
  });
  if (!response.ok) return preferredId;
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
  const connState = useSyncExternalStore(connectionStore.subscribe, () => connectionStore.state, () => connectionStore.state);
  const settings = connectionStore.settings;
  const live = use(LiveTerminalsContext);
  const terminals = useSyncExternalStore(
    live?.subscribe ?? nothing,
    () => (live?.state ?? NO_TERMINALS).terminals,
    () => (live?.state ?? NO_TERMINALS).terminals,
  );

  const rootHint = useMemo(() => {
    const matched = terminals.find(
      (term) => term.state === "live" && term.labels["omo_session"] === binding.sessionId,
    );
    const b64 = matched?.labels["omo_root_b64"];
    return typeof b64 === "string" ? decodeBase64UrlUtf8(b64) : null;
  }, [terminals, binding.sessionId]);

  const [client] = useState(() => new DashboardStreamClient());
  const registeredKeyRef = useRef<string | null>(null);
  const resolvedSourceIdRef = useRef<string>(binding.sourceId);
  const dialKeyRef = useRef<string>("");
  const [reconnectTick, setReconnectTick] = useState(0);

  const settingsKey = `${settings.mode}\0${settings.loopbackUrl}\0${settings.hostId}\0${settings.hostKey}\0${settings.token}`;
  const canDial =
    enabled &&
    typeof window !== "undefined" &&
    isConfigured(settings) &&
    binding.sourceId.trim() !== "" &&
    binding.sessionId.trim() !== "" &&
    connState.phase !== "unconfigured" &&
    connState.phase !== "host-failed";

  useEffect(() => {
    if (!canDial) return undefined;
    let cancelled = false;
    const abort = new AbortController();
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const scheduleRetry = (delayMs = RECONNECT_MS): void => {
      if (cancelled || retryTimer !== undefined) return;
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        if (!cancelled) setReconnectTick((tick) => tick + 1);
      }, delayMs);
    };

    const run = async (): Promise<void> => {
      let sourceId = binding.sourceId;
      if (rootHint !== null && settings.mode === "loopback") {
        const regKey = `${settingsKey}\0${binding.sourceId}\0${rootHint}`;
        if (registeredKeyRef.current !== regKey) {
          try {
            sourceId = await ensureLoopbackSourceRegistered(settings, binding.sourceId, rootHint, abort.signal);
            registeredKeyRef.current = regKey;
            resolvedSourceIdRef.current = sourceId;
          } catch {
            // Best-effort: fallback to binding.sourceId on stream connect.
          }
        } else {
          sourceId = resolvedSourceIdRef.current;
        }
      }
      if (cancelled) return;

      const target = {
        sourceId,
        sessionId: binding.sessionId,
        selectedLeafId: "latest",
      };
      const phase = client.state.phase;
      if (phase === "open" && dialKeyRef.current === settingsKey) {
        client.subscribe(target);
        return;
      }
      dialKeyRef.current = settingsKey;
      try {
        await client.connect(settings, target, { signal: abort.signal });
      } catch {
        if (!cancelled) scheduleRetry();
      }
    };

    void run();

    const unsub = client.subscribeListener(() => {
      if (cancelled) return;
      const next = client.state;
      if (next.phase === "closed" || next.phase === "error") {
        scheduleRetry(RECONNECT_MS);
        return;
      }
      if (next.lastError !== null && next.snapshot === null) {
        const isStartupRace =
          next.lastError.startsWith("ENOENT:") || next.lastError.startsWith("UNREGISTERED:");
        scheduleRetry(isStartupRace ? TRANSIENT_SUBSCRIBE_RETRY_MS : RECONNECT_MS);
      }
    });

    return () => {
      cancelled = true;
      abort.abort();
      unsub();
      if (retryTimer !== undefined) clearTimeout(retryTimer);
    };
  }, [canDial, client, binding.sourceId, binding.sessionId, rootHint, settings, settingsKey, reconnectTick]);

  useEffect(() => () => client.close(), [client]);

  return canDial ? client : undefined;
}
