import { base64urlDecode, base64urlEncode, type HostIdentity } from "@doriface/crypto";
import { isRecord } from "../state/files.ts";

export const MAX_LOCAL_DASHBOARD_CLIENTS = 32;
const KEY_BYTES = 32;
const MAX_NAME_LEN = 64;
const UNSAFE_NAME_CHAR = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

export class LocalDashboardClientError extends Error {
  override readonly name = "LocalDashboardClientError";
  readonly code: "INVALID_KEY" | "INVALID_NAME";

  constructor(code: "INVALID_KEY" | "INVALID_NAME", message: string) {
    super(message);
    this.code = code;
  }
}

export interface LocalDashboardClientEntry {
  readonly key: string;
  readonly name: string;
  readonly registeredAt: number;
}

export interface LocalDashboardBootstrapRequest {
  readonly clientStaticPub: string;
  readonly name?: string;
}

export interface LocalDashboardBootstrapReply {
  readonly ok: true;
  readonly hostId: string;
  readonly hostKey: string;
  readonly e2eePath: "/v1/e2ee";
  readonly stream: "dashboard";
  readonly suiteRecord?: string;
}

export interface DashboardBootstrapRoute {
  bootstrap(body: unknown): LocalDashboardBootstrapReply | { readonly error: string };
}

function normalizeClientKey(clientStaticPub: string | Uint8Array): string {
  let bytes: Uint8Array;
  if (typeof clientStaticPub === "string") {
    if (clientStaticPub.trim() === "") {
      throw new LocalDashboardClientError("INVALID_KEY", "clientStaticPub must be a base64url X25519 public key");
    }
    try {
      bytes = base64urlDecode(clientStaticPub);
    } catch {
      throw new LocalDashboardClientError("INVALID_KEY", "clientStaticPub is not valid base64url");
    }
  } else {
    bytes = clientStaticPub;
  }
  if (bytes.byteLength !== KEY_BYTES || !bytes.some((byte) => byte !== 0)) {
    throw new LocalDashboardClientError("INVALID_KEY", "clientStaticPub must be a non-zero 32-byte X25519 key");
  }
  return base64urlEncode(bytes);
}

function normalizeClientName(name: string | undefined): string {
  if (name === undefined) return "local-dashboard";
  const trimmed = name.trim();
  if (trimmed === "" || trimmed.length > MAX_NAME_LEN || UNSAFE_NAME_CHAR.test(trimmed)) {
    throw new LocalDashboardClientError("INVALID_NAME", "name must be 1-64 safe characters");
  }
  return trimmed;
}

/**
 * Bounded per-host registry of local loopback Noise client static keys authorized ONLY for `stream: "dashboard"`.
 * Bootstrapped through the Bearer-authenticated loopback HTTP route (`POST /v1/dashboard/bootstrap`), so
 * `--local-only` profiles authenticate over `/v1/e2ee` without external pairing or plaintext `/v1/push` (`K-3`).
 */
export class LocalDashboardClients {
  readonly #maxClients: number;
  readonly #onRevoked: (() => void) | undefined;
  readonly #clients = new Map<string, LocalDashboardClientEntry>();

  constructor(options: { readonly maxClients?: number; readonly onRevoked?: () => void } = {}) {
    this.#maxClients = Math.max(1, options.maxClients ?? MAX_LOCAL_DASHBOARD_CLIENTS);
    this.#onRevoked = options.onRevoked;
  }

  register(clientStaticPub: string | Uint8Array, name?: string, now = Date.now()): LocalDashboardClientEntry {
    const key = normalizeClientKey(clientStaticPub);
    const cleanName = normalizeClientName(name);
    if (this.#clients.has(key)) {
      this.#clients.delete(key);
    } else if (this.#clients.size >= this.#maxClients) {
      const oldest = this.#clients.keys().next().value;
      if (oldest !== undefined) {
        this.#clients.delete(oldest);
        this.#onRevoked?.();
      }
    }
    const entry: LocalDashboardClientEntry = { key, name: cleanName, registeredAt: now };
    this.#clients.set(key, entry);
    return entry;
  }

  has(key: string): boolean {
    return this.#clients.has(key);
  }

  hasBytes(clientStaticPub: Uint8Array): boolean {
    return this.#clients.has(base64urlEncode(clientStaticPub));
  }

  revoke(clientStaticPub: string | Uint8Array): boolean {
    const key = typeof clientStaticPub === "string" ? clientStaticPub : base64urlEncode(clientStaticPub);
    const removed = this.#clients.delete(key);
    if (removed) this.#onRevoked?.();
    return removed;
  }

  clear(): void {
    if (this.#clients.size === 0) return;
    this.#clients.clear();
    this.#onRevoked?.();
  }

  list(): readonly LocalDashboardClientEntry[] {
    return [...this.#clients.values()];
  }
}

export function parseDashboardBootstrapRequest(
  body: unknown,
): LocalDashboardBootstrapRequest | { readonly error: string } {
  if (!isRecord(body)) return { error: "dashboard bootstrap request must be a JSON object" };
  const clientStaticPub = body["clientStaticPub"];
  const name = body["name"];
  if (typeof clientStaticPub !== "string") {
    return { error: "clientStaticPub must be a base64url X25519 public key" };
  }
  if (name !== undefined && typeof name !== "string") {
    return { error: "name must be a string" };
  }
  return name === undefined ? { clientStaticPub } : { clientStaticPub, name };
}

export function createLocalDashboardBootstrap(deps: {
  readonly identity: HostIdentity;
  readonly clients: LocalDashboardClients;
  readonly suiteRecord?: () => Uint8Array | undefined;
}): DashboardBootstrapRoute {
  const hostKey = base64urlEncode(deps.identity.noise.publicKey);
  return {
    bootstrap(body: unknown): LocalDashboardBootstrapReply | { readonly error: string } {
      const parsed = parseDashboardBootstrapRequest(body);
      if ("error" in parsed) return parsed;
      try {
        deps.clients.register(parsed.clientStaticPub, parsed.name);
      } catch (error) {
        if (error instanceof LocalDashboardClientError) return { error: error.message };
        throw error;
      }
      const record = deps.suiteRecord?.();
      return {
        ok: true,
        hostId: deps.identity.hostId,
        hostKey,
        e2eePath: "/v1/e2ee",
        stream: "dashboard",
        ...(record === undefined ? {} : { suiteRecord: base64urlEncode(record) }),
      };
    },
  };
}
