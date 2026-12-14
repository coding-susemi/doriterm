import { CloseCode } from "@doriface/crypto";
import {
  createDashboardProjectionWatcher,
  type DashboardClock,
  type DashboardProjectionTarget,
  type DashboardProjectionWatcher,
  type WatchDirFactory,
} from "./projection.ts";
import { DashboardSourceError, type OmOSourceRegistry } from "./sources.ts";
import {
  type DashboardClientLine,
  type DashboardHostLine,
  type DashboardLink,
  type DashboardSubscribeLine,
  encodeDashboardLine,
  MAX_DASHBOARD_CLIENT_LINE,
  MAX_DASHBOARD_QUEUE,
  parseDashboardClientLine,
  parseDashboardHostLine,
} from "./stream-codec.ts";

export {
  encodeDashboardLine,
  MAX_DASHBOARD_CLIENT_LINE,
  MAX_DASHBOARD_QUEUE,
  parseDashboardHostLine,
  type DashboardLink,
};

export interface ServeDashboardOptions {
  readonly registry: OmOSourceRegistry | (() => OmOSourceRegistry);
  readonly clock?: DashboardClock | undefined;
  readonly watchDir?: WatchDirFactory | undefined;
  readonly coalesceMs?: number | undefined;
  readonly reconcileMs?: number | undefined;
  readonly retryFlushMs?: number | undefined;
  readonly onDroppedFrame?: ((droppedCount: number) => void) | undefined;
}

function buildTarget(registry: OmOSourceRegistry, sub: DashboardSubscribeLine): DashboardProjectionTarget {
  return {
    registry,
    sourceId: sub.sourceId,
    sessionRelPath: sub.sessionRelPath,
    selectedLeafId: sub.selectedLeafId,
    dagRelPaths: sub.dagRelPaths,
    dagDirRelPath: sub.dagDirRelPath,
    workerRelPaths: sub.workerRelPaths,
    workersDirRelPath: sub.workersDirRelPath,
    collabRelPath: sub.collabRelPath,
    advisorRelPath: sub.advisorRelPath,
  };
}

function coalesceQueuedSnapshot(queue: DashboardHostLine[], incoming: DashboardHostLine): number {
  let dropped = 0;
  for (let index = queue.length - 1; index >= 0; index -= 1) {
    const queued = queue[index];
    if (queued === undefined || (queued.t !== "snapshot" && queued.t !== "update")) continue;
    queue.splice(index, 1);
    dropped += 1;
    if (queued.t === "snapshot") {
      queue.push({
        t: "snapshot",
        epoch: incoming.t === "snapshot" || incoming.t === "update" ? incoming.epoch : queued.epoch,
        seq: incoming.t === "snapshot" || incoming.t === "update" ? incoming.seq : queued.seq,
        snapshot: incoming.t === "snapshot" || incoming.t === "update" ? incoming.snapshot : queued.snapshot,
      });
      return dropped;
    }
    if (queued.t === "update" && incoming.t === "update") {
      queue.push({
        t: "update",
        epoch: incoming.epoch,
        baseSeq: queued.baseSeq,
        seq: incoming.seq,
        snapshot: incoming.snapshot,
      });
      return dropped;
    }
  }
  if (queue.length >= MAX_DASHBOARD_QUEUE) {
    queue.shift();
    dropped += 1;
  }
  queue.push(incoming);
  return dropped;
}

export function serveDashboardStream(link: DashboardLink, options: ServeDashboardOptions): void {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const encoder = new TextEncoder();
  const retryMs = options.retryFlushMs ?? 16;
  const setTimer = options.clock ? (cb: () => void, ms: number) => options.clock?.setTimeout(cb, ms) : setTimeout;
  const clearTimer = options.clock
    ? (id: ReturnType<typeof setTimeout>) => options.clock?.clearTimeout(id)
    : clearTimeout;
  let buffer = "";
  let closed = false;
  let epoch = 0;
  let seq = 0;
  let watcher: DashboardProjectionWatcher | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let droppedFrames = 0;
  const queue: DashboardHostLine[] = [];

  const stopWatcher = (): void => {
    watcher?.stop();
    watcher = undefined;
  };
  const clearRetry = (): void => {
    if (retryTimer !== undefined) {
      clearTimer(retryTimer);
      retryTimer = undefined;
    }
  };
  const canSend = (byteLength: number): boolean => {
    const win = link.availableWindow?.();
    return win === undefined || win >= byteLength;
  };
  const flushQueue = (): void => {
    if (closed) return;
    while (queue.length > 0) {
      const next = queue[0];
      if (next === undefined) break;
      const bytes = encoder.encode(encodeDashboardLine(next));
      if (!canSend(bytes.byteLength)) {
        if (retryTimer === undefined) {
          retryTimer = setTimer(() => {
            retryTimer = undefined;
            flushQueue();
          }, retryMs);
        }
        return;
      }
      queue.shift();
      link.send(bytes);
    }
  };

  const enqueue = (frame: DashboardHostLine): void => {
    if (closed) return;
    if (frame.t === "snapshot" || frame.t === "update") {
      const dropped = coalesceQueuedSnapshot(queue, frame);
      if (dropped > 0) {
        droppedFrames += dropped;
        options.onDroppedFrame?.(droppedFrames);
      }
    } else {
      if (queue.length >= MAX_DASHBOARD_QUEUE) {
        queue.shift();
        droppedFrames += 1;
        options.onDroppedFrame?.(droppedFrames);
      }
      queue.push(frame);
    }
    flushQueue();
  };

  const handleSubscribe = (line: DashboardSubscribeLine): void => {
    stopWatcher();
    epoch += 1;
    seq = 0;
    try {
      const registry = typeof options.registry === "function" ? options.registry() : options.registry;
      const nextWatcher = createDashboardProjectionWatcher({
        target: buildTarget(registry, line),
        coalesceMs: options.coalesceMs,
        reconcileMs: options.reconcileMs,
        clock: options.clock,
        watchDir: options.watchDir,
        onSnapshot: (snapshot) => {
          const baseSeq = seq;
          seq += 1;
          enqueue({ t: "update", epoch, baseSeq, seq, snapshot });
        },
        onError: (error) => {
          const code = error instanceof DashboardSourceError ? error.code : "PROJECTION_ERROR";
          enqueue({ t: "error", code, message: error.message });
        },
      });
      watcher = nextWatcher;
      const snapshot = nextWatcher.start();
      seq = 1;
      enqueue({ t: "snapshot", epoch, seq, snapshot });
    } catch (error) {
      stopWatcher();
      const code = error instanceof DashboardSourceError ? error.code : "PROJECTION_ERROR";
      enqueue({ t: "error", code, message: error instanceof Error ? error.message : String(error) });
    }
  };

  const handleLine = (text: string): void => {
    let parsed: DashboardClientLine;
    try {
      parsed = parseDashboardClientLine(text);
    } catch (error) {
      closed = true;
      stopWatcher();
      clearRetry();
      link.close(CloseCode.CryptoFailure, error instanceof Error ? error.message : "invalid dashboard line");
      return;
    }
    switch (parsed.t) {
      case "subscribe":
        handleSubscribe(parsed);
        break;
      case "unsubscribe":
        stopWatcher();
        break;
      case "ping":
        enqueue(parsed.id === undefined ? { t: "pong" } : { t: "pong", id: parsed.id });
        break;
      case "unknown":
        enqueue({ t: "error", code: "UNKNOWN_LINE", message: "unknown dashboard request" });
        break;
    }
  };

  link.onClose(() => {
    closed = true;
    stopWatcher();
    clearRetry();
  });

  link.onData((bytes) => {
    if (closed) return;
    try {
      buffer += decoder.decode(bytes, { stream: true });
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      closed = true;
      stopWatcher();
      clearRetry();
      link.close(CloseCode.CryptoFailure, "dashboard stream line is not UTF-8");
      return;
    }
    let end = buffer.indexOf("\n");
    while (end !== -1) {
      const lineText = buffer.slice(0, end).replace(/\r$/u, "");
      buffer = buffer.slice(end + 1);
      if (lineText !== "") handleLine(lineText);
      if (closed) return;
      end = buffer.indexOf("\n");
    }
    if (encoder.encode(buffer).byteLength >= MAX_DASHBOARD_CLIENT_LINE) {
      closed = true;
      stopWatcher();
      clearRetry();
      link.close(CloseCode.CryptoFailure, "dashboard line is too long");
    }
  });
}
