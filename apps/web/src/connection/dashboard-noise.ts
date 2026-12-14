import type { ByteLink } from "@doriface/client";
import { base64urlDecode, base64urlEncode, type ClientSuite, dialWithSuite, secureLink } from "@doriface/crypto";
import { connectRelayClient } from "@doriface/relay-client";
import { directDial, pageAccess, parseDirectAddress } from "./direct-address.ts";
import { attemptDirect } from "./direct-attempt.ts";
import { canForwardPlainWs, openForwardedLink } from "./direct-forward.ts";
import { DIRECT_PATH_ENABLED } from "./direct-switch.ts";
import { loopbackOnly } from "./loopback-address.ts";
import { BROWSER_DEPS, deviceKeyFor, type RelayDeps } from "./relay-deps.ts";
import { resolveRelayTraffic } from "./relay-traffic.ts";
import type { ConnectionSettings } from "./settings.ts";
import { openWebSocketLink, type LinkOptions } from "./ws-link.ts";

const SUBPROTOCOL = "doriface.v1";

export type DashboardTransportKind = "noise-loopback" | "noise-direct" | "noise-relay";

export type DashboardTransportLink = Pick<ByteLink, "send" | "onData" | "onClose" | "close">;

export interface LoopbackDashboardEndpoints {
  readonly bootstrapUrl: string;
  readonly e2eeUrl: string;
}

export interface LocalDashboardBootstrapResult {
  readonly hostId: string;
  readonly hostKey: string;
  readonly e2eeUrl: string;
  readonly suiteRecord?: Uint8Array | undefined;
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
export type SocketOpener = (url: string, protocols: readonly string[], options?: LinkOptions) => Promise<ByteLink>;

export interface DashboardDialOptions {
  readonly signal?: AbortSignal | undefined;
  readonly deps?: RelayDeps | undefined;
  readonly fetchImpl?: FetchLike | undefined;
  readonly openSocket?: SocketOpener | undefined;
  readonly directPath?: boolean | undefined;
  readonly clientName?: string | undefined;
}

export class DashboardBootstrapError extends Error {
  override readonly name = "DashboardBootstrapError";
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export function loopbackDashboardEndpoints(loopbackUrl: string): LoopbackDashboardEndpoints {
  const checked = loopbackOnly(loopbackUrl, "hc");
  const parsed = new URL(checked);
  const httpProtocol = parsed.protocol === "wss:" ? "https:" : "http:";
  return {
    bootstrapUrl: `${httpProtocol}//${parsed.host}/v1/dashboard/bootstrap`,
    e2eeUrl: `${parsed.protocol}//${parsed.host}/v1/e2ee`,
  };
}

export function loopbackDashboardSourcesUrl(loopbackUrl: string): string {
  const checked = loopbackOnly(loopbackUrl, "hc");
  const parsed = new URL(checked);
  const httpProtocol = parsed.protocol === "wss:" ? "https:" : "http:";
  return `${httpProtocol}//${parsed.host}/v1/dashboard/sources`;
}

export async function bootstrapLocalDashboard(
  settings: Pick<ConnectionSettings, "loopbackUrl" | "token" | "keySlot">,
  options: {
    readonly clientStaticPub: string;
    readonly signal?: AbortSignal | undefined;
    readonly fetchImpl?: FetchLike | undefined;
    readonly clientName?: string | undefined;
  },
): Promise<LocalDashboardBootstrapResult> {
  const { bootstrapUrl, e2eeUrl } = loopbackDashboardEndpoints(settings.loopbackUrl);
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const response = await fetchFn(bootstrapUrl, {
    method: "POST",
    headers: {
      authorization: `Bearer ${settings.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      clientStaticPub: options.clientStaticPub,
      ...(options.clientName === undefined ? {} : { name: options.clientName }),
    }),
    cache: "no-store",
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new DashboardBootstrapError(
      detail === "" ? `dashboard bootstrap failed (${response.status})` : detail,
      response.status,
    );
  }
  const payload: unknown = await response.json();
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new DashboardBootstrapError("dashboard bootstrap returned non-object payload");
  }
  const hostId = Reflect.get(payload, "hostId");
  const hostKey = Reflect.get(payload, "hostKey");
  const stream = Reflect.get(payload, "stream");
  const suiteRecordRaw = Reflect.get(payload, "suiteRecord");
  if (typeof hostId !== "string" || hostId === "" || typeof hostKey !== "string" || hostKey === "") {
    throw new DashboardBootstrapError("dashboard bootstrap missing hostId or hostKey");
  }
  if (stream !== "dashboard") {
    throw new DashboardBootstrapError("dashboard bootstrap returned unexpected stream");
  }
  const suiteRecord =
    typeof suiteRecordRaw === "string" && suiteRecordRaw !== "" ? base64urlDecode(suiteRecordRaw) : undefined;
  return { hostId, hostKey, e2eeUrl, suiteRecord };
}

async function openNoiseDashboardSession(
  link: ByteLink,
  params: {
    readonly hostId: string;
    readonly hostKey: string;
    readonly deps: RelayDeps;
    readonly keySlot?: string | undefined;
    readonly suite: ClientSuite;
  },
) {
  const staticKey = await deviceKeyFor(link, params.deps, params.keySlot);
  return secureLink(link, {
    role: "initiator",
    hostId: params.hostId,
    staticKey,
    remoteStatic: base64urlDecode(params.hostKey),
    stream: "dashboard",
    recordBatching: true,
    suite: params.suite,
  });
}

/**
 * Opens an authenticated `stream: "dashboard"` Noise `/v1/e2ee` channel (`K-3`). Local-only loopback profiles
 * authenticate through the Bearer-protected `/v1/dashboard/bootstrap` route and never touch plaintext `/v1/push`.
 */
export async function connectDashboardNoise(
  settings: ConnectionSettings,
  options: DashboardDialOptions = {},
): Promise<{ readonly link: DashboardTransportLink; readonly transport: DashboardTransportKind }> {
  const deps = options.deps ?? BROWSER_DEPS;
  const openSocket = options.openSocket ?? openWebSocketLink;

  if (settings.mode === "loopback") {
    const staticKey = await deps.loadDeviceKey(settings.keySlot);
    const bootstrap = await bootstrapLocalDashboard(settings, {
      clientStaticPub: base64urlEncode(staticKey.publicKey),
      signal: options.signal,
      fetchImpl: options.fetchImpl,
      clientName: options.clientName,
    });
    await deps.pins.remember(bootstrap.hostId, bootstrap.suiteRecord);
    const suite = await deps.pins.quietSuite(bootstrap.hostId);
    const wsLink = await openSocket(bootstrap.e2eeUrl, [SUBPROTOCOL], { signal: options.signal });
    try {
      const secured = await openNoiseDashboardSession(wsLink, {
        hostId: bootstrap.hostId,
        hostKey: bootstrap.hostKey,
        deps,
        keySlot: settings.keySlot,
        suite,
      });
      await deps.pins.remember(bootstrap.hostId, secured.suiteRecord);
      return { link: secured, transport: "noise-loopback" };
    } catch (error) {
      wsLink.close();
      throw error;
    }
  }

  const directEnabled = (options.directPath ?? DIRECT_PATH_ENABLED) && canForwardPlainWs();
  if (directEnabled) {
    const address = parseDirectAddress(settings.directUrl);
    if (address.usable) {
      const dial = directDial(address, pageAccess());
      if (dial.kind !== "blocked") {
        const open =
          dial.kind === "forward" ? (url: string, attempt: AbortSignal) => openForwardedLink(url, attempt) : undefined;
        try {
          const secured = await dialWithSuite(
            await deps.pins.get(settings.hostId),
            settings.hostId,
            Date.now(),
            (suite) =>
              attemptDirect({
                url: dial.url,
                ...(open === undefined ? {} : { open }),
                signal: options.signal,
                secure: (link) =>
                  openNoiseDashboardSession(link, {
                    hostId: settings.hostId,
                    hostKey: settings.hostKey,
                    deps,
                    keySlot: settings.keySlot,
                    suite,
                  }),
              }),
          );
          await deps.pins.remember(settings.hostId, secured.suiteRecord);
          return { link: secured, transport: "noise-direct" };
        } catch (error) {
          if (options.signal?.aborted) throw error;
          if (!(error instanceof Error)) throw error;
        }
      }
    }
  }

  const traffic = resolveRelayTraffic();
  const opened = await deps.pins.dial(
    settings.hostId,
    async (suite) => {
      const relayLink = await connectRelayClient({
        relayUrl: settings.relayUrl,
        hostId: settings.hostId,
        bestOf: 1,
        signal: options.signal,
        ...(traffic === undefined ? {} : { traffic }),
        ...(deps.createSocket === undefined ? {} : { createSocket: deps.createSocket }),
      });
      try {
        return await openNoiseDashboardSession(relayLink, {
          hostId: settings.hostId,
          hostKey: settings.hostKey,
          deps,
          keySlot: settings.keySlot,
          suite,
        });
      } catch (error) {
        relayLink.close();
        throw error;
      }
    },
    (secured) => secured,
  );
  return { link: opened, transport: "noise-relay" };
}
