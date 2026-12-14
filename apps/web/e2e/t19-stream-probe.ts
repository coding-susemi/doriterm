#!/usr/bin/env bun
import { generateX25519, rawStaticKey } from "@doriface/crypto";
import { appendFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DashboardStreamClient } from "../src/connection/dashboard-stream.ts";
import { DEFAULT_SETTINGS } from "../src/connection/settings.ts";
import { SuitePins } from "../src/connection/suite-pins.ts";
import { DashboardPane } from "../src/dashboard/dashboard-pane.tsx";
import { setWebLocalePreference } from "../src/i18n/index.ts";

const [
  loopbackUrl,
  token,
  sourceId,
  sessionRelPath,
  leafId,
  dagRelPath,
  workersDirRelPath,
  collabRelPath,
  sessionId,
  sessionFile,
  ...flags
] = process.argv.slice(2);

if (!loopbackUrl || !token || !sourceId || !sessionRelPath || !leafId || !sessionId) {
  console.error(
    "usage: t19-stream-probe.ts <loopbackUrl> <token> <sourceId> <sessionRelPath> <leafId> <dagRelPath> <workersDirRelPath> <collabRelPath> <sessionId> <sessionFile> [--wait-stop]",
  );
  process.exit(2);
}

const waitStop = flags.includes("--wait-stop");
const kv = new Map<string, unknown>();
const keyPair = generateX25519();
const deps = {
  loadDeviceKey: async () => rawStaticKey(keyPair),
  pins: new SuitePins({
    get: async (k) => kv.get(k),
    put: async (k, v) => {
      if (v === null || v === undefined) kv.delete(k);
      else kv.set(k, v);
    },
  }),
};

const client = new DashboardStreamClient();
await client.connect(
  { ...DEFAULT_SETTINGS, mode: "loopback", loopbackUrl, token },
  {
    sourceId,
    sessionRelPath,
    selectedLeafId: leafId,
    dagRelPaths: dagRelPath ? [dagRelPath] : undefined,
    workersDirRelPath: workersDirRelPath || undefined,
    collabRelPath: collabRelPath || undefined,
  },
  { deps },
);

for (let i = 0; i < 40; i++) {
  if (client.state.phase === "open" && client.state.snapshot !== null) break;
  await Bun.sleep(100);
}

const snap1 = client.state.snapshot;
setWebLocalePreference("ko");
const koHtml =
  snap1 === null
    ? ""
    : renderToStaticMarkup(
        createElement(DashboardPane, {
          binding: { v: 1, sourceCoreId: "iso-core", sourceId, sessionId },
          snapshot: snap1,
          streamState: client.state,
          viewportWidth: 1440,
        }),
      );

if (!waitStop) {
  let seqAfterUpdate = client.state.seq ?? 0;
  if (sessionFile) {
    appendFileSync(
      sessionFile,
      JSON.stringify({
        id: "leaf-t19-2",
        parentId: leafId,
        type: "custom",
        customType: "senpi.todo-state",
        data: {
          schema: "v2",
          phases: [
            {
              name: "전환 리허설",
              tasks: [
                { content: "무-herdr hc 코어 검증", status: "completed" },
                { content: "레거시 확장 은퇴 검증", status: "in_progress" },
              ],
            },
          ],
        },
      }) + "\n",
      "utf8",
    );
    client.subscribe({
      sourceId,
      sessionRelPath,
      selectedLeafId: "leaf-t19-2",
      dagRelPaths: dagRelPath ? [dagRelPath] : undefined,
      workersDirRelPath: workersDirRelPath || undefined,
      collabRelPath: collabRelPath || undefined,
    });
    for (let i = 0; i < 30; i++) {
      if (client.state.snapshot?.selectedLeafId === "leaf-t19-2" && (client.state.seq ?? 0) >= 1) {
        seqAfterUpdate = client.state.seq ?? 0;
        break;
      }
      await Bun.sleep(100);
    }
  }
  const snap2 = client.state.snapshot;
  const result = {
    phase: client.state.phase,
    transport: client.state.transport,
    lastError: client.state.lastError,
    seq1: snap1 ? 1 : 0,
    seq2: seqAfterUpdate,
    todoTotal: snap1?.todo.counts.total ?? 0,
    todoCompletedAfterUpdate: snap2?.todo.counts.completed ?? 0,
    dagRuns: snap1?.dag.runs.length ?? 0,
    workers: snap1?.workers.workers.length ?? 0,
    collabCards: snap1?.collab.cards.length ?? 0,
    koHasTodo: koHtml.includes("무-herdr hc 코어 검증"),
    koHasWorker: koHtml.includes("전환 리허설 워커"),
    koHasTitle: koHtml.includes("대시보드"),
  };
  client.close();
  console.log(JSON.stringify(result));
  process.exit(0);
}

console.log(JSON.stringify({ ready: true, phase: client.state.phase, seq: client.state.seq }));
await new Promise<void>((resolve) => {
  process.stdin.resume();
  process.stdin.once("data", () => resolve());
});
for (let i = 0; i < 40; i++) {
  if (client.state.phase === "closed" || client.state.phase === "error") break;
  await Bun.sleep(100);
}
const failHtml = renderToStaticMarkup(
  createElement(DashboardPane, {
    binding: { v: 1, sourceCoreId: "iso-core", sourceId, sessionId },
    snapshot: null,
    streamState: client.state,
    viewportWidth: 1440,
  }),
);
console.log(
  JSON.stringify({
    phase: client.state.phase,
    lastError: client.state.lastError,
    hasDisconnectedLabel: failHtml.includes("연결 종료") || failHtml.includes("스트림 오류"),
    hasWaitingBody: failHtml.includes("할 일 상태 대기 중"),
  }),
);
process.exit(0);
