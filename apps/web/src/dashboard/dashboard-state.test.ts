import type { DashboardStateV1 } from "@doriface/protocol/panels";
import { describe, expect, test } from "bun:test";
import type { DashboardSnapshot } from "../connection/dashboard-types.ts";
import { terminal } from "../roster/fake-core.test-support.ts";
import type { StorageLike } from "../storage/guarded.ts";
import {
  buildFilteredWorkerTree,
  DEFAULT_DASHBOARD_DEVICE_PREFS,
  filterCollabCards,
  filterDagRuns,
  filterTodoPhases,
  loadDashboardDevicePrefs,
  normalizeNfcQuery,
  saveDashboardDevicePrefs,
  validateOwnedTerminal,
} from "./dashboard-state.ts";

function memoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

const BINDING: DashboardStateV1 = {
  v: 1,
  sourceCoreId: "core-1",
  sourceId: "omo-1",
  sessionId: "sess-1",
  on: "build-box",
};

const SNAPSHOT: DashboardSnapshot = {
  v: 1,
  sourceId: "omo-1",
  sessionId: "sess-1",
  selectedLeafId: "leaf-a",
  branchEntryIds: ["root", "leaf-a"],
  todo: {
    availability: "current",
    phases: [
      {
        name: "인증 계층",
        tasks: [
          { content: "가나다 NFD 검증 [ulwbrain]", status: "in_progress" },
          { content: "로그 정리", status: "pending" },
        ],
      },
      {
        name: "다른 단계",
        tasks: [{ content: "완료 항목", status: "completed" }],
      },
    ],
    ask: null,
    sourceEntryId: "leaf-a",
    counts: { total: 3, closed: 1, open: 2, completed: 1, dropped: 0, inProgress: 1, pending: 1 },
    phaseSummaries: [],
    target: {
      phaseIndex: 0,
      taskIndex: 0,
      phaseName: "인증 계층",
      key: '["인증 계층",0,"가나다 NFD 검증 [ulwbrain]",0]',
      content: "가나다 NFD 검증 [ulwbrain]",
      status: "in_progress",
    },
    skippedMalformedLines: 0,
  },
  dag: {
    runs: [
      {
        runId: "run-1",
        runKey: "wave-5",
        name: "빌드 파이프라인",
        status: "running",
        createdAt: "2026-12-14T00:00:00Z",
        updatedAt: "2026-12-14T00:01:00Z",
        nodes: [
          { id: "n1", label: "루트 준비", state: "completed", attempt: 1 },
          { id: "n2", label: "중간 컴파일", state: "completed", attempt: 1 },
          { id: "n3", label: "한글 UI 검증", state: "running", attempt: 1 },
          { id: "n4", label: "무관한 형제 노드", state: "pending", attempt: 0 },
        ],
        edges: [
          { from: "n1", to: "n2" },
          { from: "n2", to: "n3" },
          { from: "n1", to: "n4" },
        ],
        layers: [
          [{ id: "n1", label: "루트 준비", state: "completed", attempt: 1 }],
          [
            { id: "n2", label: "중간 컴파일", state: "completed", attempt: 1 },
            { id: "n4", label: "무관한 형제 노드", state: "pending", attempt: 0 },
          ],
          [{ id: "n3", label: "한글 UI 검증", state: "running", attempt: 1 }],
        ],
        cycleIsolated: false,
      },
    ],
    limited: false,
    skippedMalformedFiles: 0,
    skippedForeignRuns: 0,
    skippedUnsupportedSchema: 0,
  },
  workers: {
    workers: [
      {
        id: "st_root",
        parentSessionId: "sess-1",
        description: "상위 오케스트레이터",
        agent: "atlas",
        status: "running",
      },
      {
        id: "st_mid",
        parentTaskId: "st_root",
        parentSessionId: "sess-1",
        description: "중간 워커",
        agent: "build",
        status: "running",
      },
      {
        id: "st_leaf",
        parentTaskId: "st_mid",
        parentSessionId: "sess-1",
        description: "한글 필터 대상 [ulwbrain]",
        agent: "qa",
        status: "running",
      },
      {
        id: "st_sibling",
        parentTaskId: "st_root",
        parentSessionId: "sess-1",
        description: "형제 워커",
        agent: "quick",
        status: "completed",
      },
    ],
    limited: false,
    skippedMalformedFiles: 0,
  },
  collab: {
    cards: [
      {
        id: "ask-1",
        kind: "ask",
        entryId: "e1",
        leafId: "leaf-a",
        summary: "[ulwbrain] 한글 협업 질의",
        ok: true,
        reply: { summary: "응답 완료", ok: true, latencyMs: 14 },
      },
      {
        id: "notify-2",
        kind: "notify",
        entryId: "e2",
        leafId: "leaf-a",
        summary: "unrelated notice",
        ok: true,
        reply: null,
      },
    ],
    advisor: { state: "on", jobId: "job-1", consults: 2, stops: 0, lastAt: "2026-12-14T00:00:00Z", limited: false },
    limited: false,
    totalMatched: 2,
    skippedMalformedLines: 0,
  },
  revision: 1,
  capturedAt: 1_700_000_000_000,
};

describe("dashboard device persistence, NFC Hangul ancestor filtering, and terminal ownership validation", () => {
  test("device preferences persist Follow, NFC filter, activeRole, and scrollAnchors per device", () => {
    const storage = memoryStorage();
    expect(loadDashboardDevicePrefs(BINDING, storage)).toEqual(DEFAULT_DASHBOARD_DEVICE_PREFS);

    const nfdHangul = "\u1112\u1161\u11AB\u1100\u1173\u11AF";
    expect(normalizeNfcQuery(nfdHangul)).toBe("한글");

    saveDashboardDevicePrefs(
      BINDING,
      {
        follow: false,
        filter: nfdHangul,
        activeRole: "workers",
        completedExpanded: true,
        scrollAnchors: { todo: 120, collab: 40, workers: 88, dag: 16 },
      },
      storage,
    );

    const loaded = loadDashboardDevicePrefs(BINDING, storage);
    expect(loaded).toEqual({
      follow: false,
      filter: "한글",
      activeRole: "workers",
      completedExpanded: true,
      scrollAnchors: { todo: 120, collab: 40, workers: 88, dag: 16 },
    });
  });

  test("NFD Hangul query matches NFC text and preserves ancestor context across Todo, Workers, DAG, and Collab plus [ulwbrain] tags", () => {
    const nfdQuery = "\u1112\u1161\u11AB\u1100\u1173\u11AF";

    const todos = filterTodoPhases(SNAPSHOT.todo.phases, "가나다");
    expect(todos).toHaveLength(1);
    expect(todos[0]?.name).toBe("인증 계층");
    expect(todos[0]?.tasks).toEqual([{ content: "가나다 NFD 검증 [ulwbrain]", status: "in_progress" }]);

    const workers = buildFilteredWorkerTree(SNAPSHOT.workers.workers, nfdQuery);
    expect(workers.map((w) => [w.worker.id, w.depth, w.matchedDirect])).toEqual([
      ["st_root", 0, false],
      ["st_mid", 1, false],
      ["st_leaf", 2, true],
    ]);
    expect(workers.find((w) => w.worker.id === "st_leaf")?.worker.description).toContain("[ulwbrain]");

    const dags = filterDagRuns(SNAPSHOT.dag.runs, nfdQuery);
    expect(dags).toHaveLength(1);
    expect(dags[0]?.nodes.map((n) => n.id)).toEqual(["n1", "n2", "n3"]);

    const collabs = filterCollabCards(SNAPSHOT.collab.cards, "[ulwbrain]");
    expect(collabs).toHaveLength(1);
    expect(collabs[0]?.summary).toContain("[ulwbrain]");
  });

  test("validateOwnedTerminal rejects stale, missing, or foreign-machine terminals without side effects", () => {
    const liveTerminals = [
      terminal("build-box/t1", { state: "live" }),
      terminal("build-box/t-dead", { state: "finished" }),
      terminal("other-host/t2", { state: "live" }),
    ];

    expect(validateOwnedTerminal("build-box/t1", { liveTerminals, expectedMachine: "build-box" })).toEqual({
      ok: true,
      address: "build-box/t1",
    });
    expect(validateOwnedTerminal("build-box/t-dead", { liveTerminals, expectedMachine: "build-box" })).toEqual({
      ok: false,
      reasonKey: "error.terminalUnavailable",
    });
    expect(validateOwnedTerminal("other-host/t2", { liveTerminals, expectedMachine: "build-box" })).toEqual({
      ok: false,
      reasonKey: "error.terminalUnavailable",
    });
    expect(validateOwnedTerminal(null, { liveTerminals, expectedMachine: "build-box" })).toEqual({
      ok: false,
      reasonKey: "error.terminalUnavailable",
    });
  });
});
