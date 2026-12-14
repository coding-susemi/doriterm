import {
  connectDashboardNoise,
  type DashboardDialOptions,
  type DashboardTransportKind,
  type DashboardTransportLink,
} from "./dashboard-noise.ts";
import {
  type DashboardHostFrame,
  type DashboardSnapshot,
  type DashboardSubscribeTarget,
  encodePingRequest,
  encodeSubscribeRequest,
  encodeUnsubscribeRequest,
  parseDashboardHostFrame,
} from "./dashboard-stream-codec.ts";
import type { ConnectionSettings } from "./settings.ts";

export * from "./dashboard-noise.ts";
export * from "./dashboard-stream-codec.ts";

export const MAX_DASHBOARD_CLIENT_QUEUE = 4;
export const MAX_DASHBOARD_HOST_LINE_BYTES = 4 * 1024 * 1024;

export type DashboardStreamPhase = "idle" | "connecting" | "open" | "resyncing" | "closed" | "error";

export interface DashboardStreamState {
  readonly phase: DashboardStreamPhase;
  readonly transport: DashboardTransportKind | null;
  readonly epoch: number | null;
  readonly seq: number | null;
  readonly snapshot: DashboardSnapshot | null;
  readonly resyncCount: number;
  readonly droppedFrames: number;
  readonly queueLength: number;
  readonly lastError: string | null;
  readonly lastPongId: string | number | null;
}

type DataFrame = Extract<DashboardHostFrame, { readonly t: "snapshot" | "update" }>;

function coalesceInboundFrame(queue: DataFrame[], incoming: DataFrame): number {
  let dropped = 0;
  if (incoming.t === "snapshot") {
    dropped = queue.length;
    queue.length = 0;
    queue.push(incoming);
    return dropped;
  }
  const last = queue.at(-1);
  if (last !== undefined && last.t === "update" && last.epoch === incoming.epoch && last.seq === incoming.baseSeq) {
    queue[queue.length - 1] = {
      t: "update",
      epoch: incoming.epoch,
      baseSeq: last.baseSeq,
      seq: incoming.seq,
      snapshot: incoming.snapshot,
    };
    return 1;
  }
  while (queue.length >= MAX_DASHBOARD_CLIENT_QUEUE) {
    queue.shift();
    dropped += 1;
  }
  queue.push(incoming);
  return dropped;
}

export class DashboardStreamClient {
  readonly #encoder = new TextEncoder();
  readonly #listeners = new Set<() => void>();
  readonly #queue: DataFrame[] = [];
  readonly #maxQueue: number;
  #decoder = new TextDecoder("utf-8", { fatal: true });
  #link: DashboardTransportLink | null = null;
  #unsubData: (() => void) | null = null;
  #unsubClose: (() => void) | null = null;
  #buffer = "";
  #target: DashboardSubscribeTarget | null = null;
  #awaitingSnapshot = false;
  #paused = false;
  #state: DashboardStreamState = {
    phase: "idle",
    transport: null,
    epoch: null,
    seq: null,
    snapshot: null,
    resyncCount: 0,
    droppedFrames: 0,
    queueLength: 0,
    lastError: null,
    lastPongId: null,
  };

  constructor(options: { readonly maxQueue?: number } = {}) {
    this.#maxQueue = Math.max(1, options.maxQueue ?? MAX_DASHBOARD_CLIENT_QUEUE);
  }

  get state(): DashboardStreamState {
    return this.#state;
  }

  subscribeListener = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  getSnapshot = (): DashboardStreamState => this.#state;

  attach(link: DashboardTransportLink, transport: DashboardTransportKind): void {
    this.#detach();
    this.#link = link;
    this.#buffer = "";
    this.#queue.length = 0;
    this.#updateState({
      phase: "open",
      transport,
      epoch: null,
      seq: null,
      queueLength: 0,
      lastError: null,
    });
    this.#unsubData = link.onData((bytes) => {
      if (this.#link !== link) return;
      this.#onData(bytes);
    });
    this.#unsubClose = link.onClose((error) => {
      if (this.#link !== link) return;
      this.#unsubData?.();
      this.#unsubClose?.();
      this.#unsubData = null;
      this.#unsubClose = null;
      this.#link = null;
      this.#awaitingSnapshot = false;
      this.#updateState({
        phase: error === undefined ? "closed" : "error",
        lastError: error === undefined ? null : error.message,
      });
    });
  }

  async connect(
    settings: ConnectionSettings,
    target: DashboardSubscribeTarget,
    options: DashboardDialOptions = {},
  ): Promise<void> {
    const previous = this.#target;
    this.#updateState({
      phase: "connecting",
      lastError: null,
      ...(previous !== null && (previous.sourceId !== target.sourceId || previous.sessionId !== target.sessionId)
        ? { snapshot: null }
        : {}),
    });
    const { link, transport } = await connectDashboardNoise(settings, options);
    if (options.signal?.aborted === true) {
      link.close();
      return;
    }
    this.attach(link, transport);
    this.subscribe(target);
  }

  subscribe(target: DashboardSubscribeTarget): void {
    const targetChanged =
      this.#target !== null &&
      (this.#target.sourceId !== target.sourceId || this.#target.sessionId !== target.sessionId);
    this.#target = target;
    this.#queue.length = 0;
    this.#awaitingSnapshot = true;
    this.#updateState({
      epoch: null,
      seq: null,
      queueLength: 0,
      lastError: null,
      ...(targetChanged ? { snapshot: null } : {}),
    });
    this.#send(encodeSubscribeRequest(target));
  }

  unsubscribe(): void {
    this.#target = null;
    this.#awaitingSnapshot = false;
    this.#queue.length = 0;
    this.#updateState({ queueLength: 0 });
    this.#send(encodeUnsubscribeRequest());
  }

  ping(id?: string | number): void {
    this.#send(encodePingRequest(id));
  }

  setPaused(paused: boolean): void {
    this.#paused = paused;
    if (!paused) this.flush();
  }

  flush(): void {
    while (this.#queue.length > 0) {
      const next = this.#queue.shift();
      if (next === undefined) break;
      this.#applyDataFrame(next);
    }
    if (this.#state.queueLength !== this.#queue.length) {
      this.#updateState({ queueLength: this.#queue.length });
    }
  }

  close(): void {
    this.#detach();
    this.#updateState({ phase: "closed", queueLength: 0 });
  }

  #detach(): void {
    const prev = this.#link;
    const unsubData = this.#unsubData;
    const unsubClose = this.#unsubClose;
    this.#link = null;
    this.#unsubData = null;
    this.#unsubClose = null;
    this.#decoder = new TextDecoder("utf-8", { fatal: true });
    this.#buffer = "";
    this.#queue.length = 0;
    this.#awaitingSnapshot = false;
    unsubData?.();
    unsubClose?.();
    prev?.close();
  }

  #send(text: string): void {
    this.#link?.send(this.#encoder.encode(text));
  }

  #onData(bytes: Uint8Array): void {
    try {
      this.#buffer += this.#decoder.decode(bytes, { stream: true });
    } catch (error) {
      this.#detach();
      this.#updateState({
        phase: "error",
        lastError: error instanceof Error ? error.message : "invalid UTF-8 on dashboard stream",
      });
      return;
    }
    let end = this.#buffer.indexOf("\n");
    while (end !== -1) {
      const line = this.#buffer.slice(0, end).replace(/\r$/u, "");
      this.#buffer = this.#buffer.slice(end + 1);
      if (line !== "") this.#onLine(line);
      end = this.#buffer.indexOf("\n");
    }
    if (this.#encoder.encode(this.#buffer).byteLength >= MAX_DASHBOARD_HOST_LINE_BYTES) {
      this.#detach();
      this.#updateState({ phase: "error", lastError: "dashboard frame exceeded line limit" });
    }
  }

  #onLine(line: string): void {
    let frame: DashboardHostFrame;
    try {
      frame = parseDashboardHostFrame(line);
    } catch (error) {
      this.#updateState({ lastError: error instanceof Error ? error.message : String(error) });
      this.#requestResync();
      return;
    }
    if (frame.t === "pong") {
      this.#updateState({ lastPongId: frame.id ?? null });
      return;
    }
    if (frame.t === "error") {
      this.#updateState({ lastError: `${frame.code}: ${frame.message}` });
      return;
    }
    const dropped =
      this.#queue.length >= this.#maxQueue && frame.t === "update"
        ? coalesceInboundFrame(this.#queue, frame)
        : this.#enqueueFrame(frame);
    if (this.#paused) {
      this.#updateState({ queueLength: this.#queue.length, droppedFrames: this.#state.droppedFrames + dropped });
    } else {
      // The normal path drains synchronously; publishing its transient queue depth renders subscribers twice.
      this.flush();
    }
  }

  #enqueueFrame(frame: DataFrame): number {
    if (frame.t === "snapshot") {
      const dropped = this.#queue.length;
      this.#queue.length = 0;
      this.#queue.push(frame);
      return dropped;
    }
    if (this.#queue.length >= this.#maxQueue) {
      return coalesceInboundFrame(this.#queue, frame);
    }
    this.#queue.push(frame);
    return 0;
  }

  #applyDataFrame(frame: DataFrame): void {
    if (frame.t === "snapshot") {
      if (this.#state.epoch !== null && frame.epoch < this.#state.epoch) return;
      this.#awaitingSnapshot = false;
      this.#updateState({
        phase: "open",
        epoch: frame.epoch,
        seq: frame.seq,
        snapshot: frame.snapshot,
        lastError: null,
        queueLength: this.#queue.length,
      });
      return;
    }
    const currentEpoch = this.#state.epoch;
    const currentSeq = this.#state.seq;
    if (
      this.#awaitingSnapshot ||
      currentEpoch === null ||
      currentSeq === null ||
      frame.epoch !== currentEpoch ||
      frame.baseSeq !== currentSeq ||
      frame.seq <= currentSeq
    ) {
      this.#requestResync();
      return;
    }
    this.#updateState({
      phase: "open",
      epoch: frame.epoch,
      seq: frame.seq,
      snapshot: frame.snapshot,
      lastError: null,
      queueLength: this.#queue.length,
    });
  }

  #requestResync(): void {
    this.#queue.length = 0;
    this.#awaitingSnapshot = true;
    this.#updateState({
      phase: "resyncing",
      epoch: null,
      seq: null,
      resyncCount: this.#state.resyncCount + 1,
      queueLength: 0,
    });
    if (this.#target !== null) {
      this.#send(encodeSubscribeRequest(this.#target));
    }
  }

  #updateState(patch: Partial<DashboardStreamState>): void {
    this.#state = { ...this.#state, ...patch };
    for (const listener of this.#listeners) listener();
  }
}
