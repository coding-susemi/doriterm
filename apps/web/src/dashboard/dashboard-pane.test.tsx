import { resetLocaleStore } from "@doriface/i18n";
import type { DashboardStateV1 } from "@doriface/protocol/panels";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { DashboardStreamClient, type DashboardTransportLink } from "../connection/dashboard-stream.ts";
import type { DashboardSnapshot } from "../connection/dashboard-types.ts";
import { setWebLocalePreference } from "../i18n/index.ts";
import { terminal } from "../roster/fake-core.test-support.ts";
import type { StorageLike } from "../storage/guarded.ts";
import type { PanelActions } from "../workspace/pane-kinds.tsx";
import { DashboardPane } from "./dashboard-pane.tsx";

const noop = (): void => undefined;

class MiniNode {
  readonly nodeType: number;
  readonly tagName: string;
  readonly nodeName: string;
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  readonly ownerDocument: MiniDocument;
  readonly childNodes: MiniNode[] = [];
  readonly listeners = new Map<string, ((event: Record<string, unknown>) => void)[]>();
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, string> = {};
  parentNode: MiniNode | null = null;
  parentElement: MiniNode | null = null;
  value = "";
  type = "";
  className = "";
  scrollTop = 0;
  data = "";
  focusCalls = 0;
  scrollIntoViewCalls = 0;

  constructor(nodeType: number, tagName: string, doc: MiniDocument, text = "") {
    this.nodeType = nodeType;
    this.tagName = tagName;
    this.nodeName = tagName;
    this.ownerDocument = doc;
    this.data = text;
  }

  get textContent(): string {
    if (this.nodeType === 3) return this.data;
    return this.childNodes.map((child) => child.textContent).join("");
  }

  set textContent(next: string) {
    if (this.nodeType === 3) {
      this.data = next;
      return;
    }
    this.childNodes.length = 0;
    if (next !== "") {
      this.appendChild(this.ownerDocument.createTextNode(next));
    }
  }

  appendChild(child: MiniNode): MiniNode {
    if (child.parentNode !== null) child.parentNode.removeChild(child);
    child.parentNode = this;
    child.parentElement = this.nodeType === 1 ? this : null;
    this.childNodes.push(child);
    return child;
  }

  insertBefore(child: MiniNode, ref: MiniNode | null): MiniNode {
    if (ref === null) return this.appendChild(child);
    if (child.parentNode !== null) child.parentNode.removeChild(child);
    const idx = this.childNodes.indexOf(ref);
    child.parentNode = this;
    child.parentElement = this.nodeType === 1 ? this : null;
    if (idx === -1) this.childNodes.push(child);
    else this.childNodes.splice(idx, 0, child);
    return child;
  }

  removeChild(child: MiniNode): MiniNode {
    const idx = this.childNodes.indexOf(child);
    if (idx !== -1) this.childNodes.splice(idx, 1);
    child.parentNode = null;
    child.parentElement = null;
    return child;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === "value") this.value = value;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  addEventListener(type: string, listener: (event: Record<string, unknown>) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, listener: (event: Record<string, unknown>) => void): void {
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      list.filter((fn) => fn !== listener),
    );
  }

  dispatchEvent(event: Record<string, unknown>): boolean {
    const type = typeof event["type"] === "string" ? event["type"] : "";
    const target = event["target"] ?? this;
    const payload = { ...event, target, currentTarget: this, preventDefault: noop, stopPropagation: noop };
    for (const fn of this.listeners.get(type) ?? []) fn(payload);
    if (this.parentNode !== null && event["bubbles"] !== false) {
      this.parentNode.dispatchEvent({ ...event, target, currentTarget: this.parentNode });
    }
    return true;
  }

  focus(): void {
    this.focusCalls += 1;
    this.ownerDocument.activeElement = this;
  }

  scrollIntoView(): void {
    this.scrollIntoViewCalls += 1;
  }

  click(): void {
    this.dispatchEvent({ type: "click", bubbles: true });
  }

  contains(other: MiniNode | null): boolean {
    let current: MiniNode | null = other;
    while (current !== null) {
      if (current === this) return true;
      current = current.parentNode;
    }
    return false;
  }

  findAll(predicate: (node: MiniNode) => boolean, out: MiniNode[] = []): MiniNode[] {
    if (predicate(this)) out.push(this);
    for (const child of this.childNodes) child.findAll(predicate, out);
    return out;
  }
}

function NoFrame(): void {}

class MiniDocument {
  activeElement: MiniNode | null = null;
  readonly documentElement: MiniNode;
  readonly defaultView: {
    readonly innerWidth: number;
    readonly innerHeight: number;
    readonly screen: { readonly width: number; readonly height: number };
    readonly matchMedia: (q: string) => MediaQueryList;
    readonly addEventListener: () => void;
    readonly removeEventListener: () => void;
    readonly HTMLIFrameElement: () => void;
    readonly HTMLInputElement: typeof MiniNode;
    readonly HTMLElement: typeof MiniNode;
  };

  constructor() {
    this.documentElement = new MiniNode(1, "HTML", this);
    this.defaultView = {
      innerWidth: 1440,
      innerHeight: 900,
      screen: { width: 1440, height: 900 },
      matchMedia: (q) =>
        ({
          matches: false,
          media: q,
          onchange: null,
          addEventListener: noop,
          removeEventListener: noop,
          addListener: noop,
          removeListener: noop,
          dispatchEvent: () => false,
        }) as unknown as MediaQueryList,
      addEventListener: noop,
      removeEventListener: noop,
      HTMLIFrameElement: NoFrame,
      HTMLInputElement: MiniNode,
      HTMLElement: MiniNode,
    };
  }

  createElement(tag: string): MiniNode {
    return new MiniNode(1, tag.toUpperCase(), this);
  }

  createElementNS(_ns: string, tag: string): MiniNode {
    return new MiniNode(1, tag.toUpperCase(), this);
  }

  createTextNode(text: string): MiniNode {
    return new MiniNode(3, "#text", this, text);
  }

  createComment(text: string): MiniNode {
    return new MiniNode(8, "#comment", this, text);
  }

  addEventListener(): void {}
  removeEventListener(): void {}
}

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

const BINDING: DashboardStateV1 = {
  v: 1,
  sourceCoreId: "core-1",
  sourceId: "omo-1",
  sessionId: "sess-ui",
  on: "",
};

function makeSnapshot(revision: number, targetContent: string): DashboardSnapshot {
  return {
    v: 1,
    sourceId: "omo-1",
    sessionId: "sess-ui",
    selectedLeafId: "leaf-1",
    branchEntryIds: ["root", "leaf-1"],
    todo: {
      availability: "current",
      phases: [{ name: "1단계", tasks: [{ content: targetContent, status: "in_progress" }] }],
      ask: { entryId: "e0", text: '<hc from="t88">raw ask prompt</hc>', capturedAt: 1_700_000_000_000 },
      sourceEntryId: "leaf-1",
      counts: { total: 1, closed: 0, open: 1, completed: 0, dropped: 0, inProgress: 1, pending: 0 },
      phaseSummaries: [
        {
          key: '["1단계",0]',
          phaseIndex: 0,
          taskKeys: [`["1단계",0,${JSON.stringify(targetContent)},0]`],
          counts: { total: 1, closed: 0, open: 1, completed: 0, dropped: 0, inProgress: 1, pending: 0 },
        },
      ],
      target: {
        phaseIndex: 0,
        taskIndex: 0,
        phaseName: "1단계",
        key: `["1단계",0,${JSON.stringify(targetContent)},0]`,
        content: targetContent,
        status: "in_progress",
      },
      skippedMalformedLines: 0,
    },
    dag: {
      runs: [
        {
          runId: "run-1",
          runKey: "wave-5",
          name: "파이프라인",
          status: "running",
          createdAt: "2026-12-14T00:00:00Z",
          updatedAt: "2026-12-14T00:00:00Z",
          nodes: [{ id: "n1", label: "빌드", state: "running", attempt: 1 }],
          edges: [],
          layers: [[{ id: "n1", label: "빌드", state: "running", attempt: 1 }]],
          cycleIsolated: false,
        },
      ],
      limited: false,
      skippedMalformedFiles: 0,
      skippedForeignRuns: 0,
      skippedUnsupportedSchema: 0,
    },
    workers: {
      workers: [{ id: "st_w1", parentSessionId: "sess-ui", description: "[ulwbrain] 작업자", status: "running" }],
      limited: false,
      skippedMalformedFiles: 0,
    },
    collab: {
      cards: [
        {
          id: "c1",
          kind: "ask",
          entryId: "e1",
          leafId: "leaf-1",
          summary: "[ulwbrain] 검증 질의",
          ok: true,
          reply: { summary: "확인됨", ok: true, latencyMs: 12 },
        },
      ],
      advisor: { state: "on", jobId: "j1", consults: 1, stops: 0, lastAt: "2026-12-14T00:00:00Z", limited: false },
      limited: false,
      totalMatched: 1,
      skippedMalformedLines: 0,
    },
    revision,
    capturedAt: 1_700_000_000_000 + revision,
  };
}

function makeFakeLink(): {
  readonly link: DashboardTransportLink;
  pushFrame(frame: object): void;
} {
  const onDataSet = new Set<(bytes: Uint8Array) => void>();
  const onCloseSet = new Set<(error?: Error) => void>();
  const enc = new TextEncoder();
  return {
    link: {
      send: noop,
      onData: (cb) => {
        onDataSet.add(cb);
        return () => onDataSet.delete(cb);
      },
      onClose: (cb) => {
        onCloseSet.add(cb);
        return () => onCloseSet.delete(cb);
      },
      close: () => {
        for (const cb of onCloseSet) cb(undefined);
      },
    },
    pushFrame: (frame) => {
      const bytes = enc.encode(`${JSON.stringify(frame)}\n`);
      for (const cb of onDataSet) cb(bytes);
    },
  };
}

const LIVE_TERMINAL = terminal("t1", { name: "main", state: "live" });

let doc: MiniDocument;
let container: MiniNode;
let root: Root;

beforeEach(() => {
  doc = new MiniDocument();
  container = doc.createElement("div");
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: doc.defaultView,
    document: doc,
    matchMedia: doc.defaultView.matchMedia,
    HTMLElement: MiniNode,
  });
  root = createRoot(container as unknown as Element);
});

afterEach(async () => {
  await act(async () => root.unmount());
  resetLocaleStore();
  for (const key of ["IS_REACT_ACT_ENVIRONMENT", "window", "document", "matchMedia", "HTMLElement"]) {
    Reflect.deleteProperty(globalThis, key);
  }
});

describe("Todo 11 DashboardPane responsive UI, Follow persistence, focus safety, and validated actions", () => {
  test("renders desktop 28:28:30 4-pane layout and 390px phone 4-role selector sharing identical DTO/actions", () => {
    setWebLocalePreference("ko");
    const snap = makeSnapshot(1, "현재 작업 [ulwbrain]");
    const storage = memoryStorage();

    const desktopHtml = renderToStaticMarkup(
      <DashboardPane binding={BINDING} snapshot={snap} viewportWidth={1440} storage={storage} />,
    );
    expect(desktopHtml).toContain('data-layout="desktop-4pane"');
    expect(desktopHtml).toContain('data-ratios="28:28:30"');
    expect(desktopHtml).toContain("grid-template-columns:28fr 28fr 30fr");
    expect(desktopHtml).toContain("현재 작업 [ulwbrain]");
    expect(desktopHtml).toContain("I. 1단계");
    expect(desktopHtml).not.toContain("대기 중인 질문");
    expect(desktopHtml).not.toContain("raw ask prompt");
    expect(desktopHtml).not.toContain("현재:");
    expect(desktopHtml).toContain("[ulwbrain] 검증 질의");
    expect(desktopHtml).toContain("[ulwbrain] 작업자");

    const idleSplitHtml = renderToStaticMarkup(
      <DashboardPane binding={BINDING} snapshot={null} viewportWidth={1440} storage={storage} heading={false} />,
    );
    expect(idleSplitHtml).not.toContain("data-dashboard-toolbar");
    expect(idleSplitHtml).not.toContain("data-dashboard-status");

    const phoneHtml = renderToStaticMarkup(
      <DashboardPane binding={BINDING} snapshot={snap} viewportWidth={390} storage={storage} />,
    );
    expect(phoneHtml).toContain('data-layout="phone-tabs"');
    expect(phoneHtml).toContain('role="tablist"');
    expect(phoneHtml).toContain('data-role-tab="todo"');
    expect(phoneHtml).toContain('data-role-tab="collab"');
    expect(phoneHtml).toContain('data-role-tab="workers"');
    expect(phoneHtml).toContain('data-role-tab="dag"');
  });

  test("Auto-follow is 100% automatic without a Follow button, hides toolbar when open without heading, pauses on interaction, and resumes when focus/pointer leaves", async () => {
    setWebLocalePreference("ko");
    const storage = memoryStorage();
    const stream = new DashboardStreamClient();
    const link1 = makeFakeLink();
    stream.attach(link1.link, "noise-loopback");
    link1.pushFrame({ t: "snapshot", epoch: 1, seq: 1, snapshot: makeSnapshot(1, "초기 작업") });

    const shown: string[] = [];
    const shownBeside: { readonly address: string; readonly tab: string; readonly pane: string }[] = [];
    const actions: Pick<PanelActions, "show" | "showBeside"> = {
      show: (address) => void shown.push(address),
      showBeside: (address, tab, pane) => void shownBeside.push({ address, tab, pane }),
    };

    const terminalSentinel = doc.createElement("textarea");
    doc.activeElement = terminalSentinel;

    await act(async () => {
      root.render(
        <DashboardPane
          binding={BINDING}
          stream={stream}
          actions={actions}
          tab="tab-1"
          pane="pane-dash"
          terminalAddress="t1"
          liveTerminals={[LIVE_TERMINAL]}
          viewportWidth={1440}
          storage={storage}
          heading={false}
        />,
      );
    });

    await act(async () => {
      link1.pushFrame({ t: "update", epoch: 1, baseSeq: 1, seq: 2, snapshot: makeSnapshot(2, "후속 작업") });
    });

    const targetItem = container.findAll((n) => n.getAttribute("data-follow-target") === "true")[0];
    expect(targetItem).toBeDefined();
    expect(targetItem?.scrollIntoViewCalls).toBeGreaterThanOrEqual(1);
    expect(doc.activeElement).toBe(terminalSentinel);
    expect(container.findAll((n) => n.focusCalls > 0)).toHaveLength(0);

    // No red-box toolbar header or Follow button when stream is open and heading=false.
    expect(container.findAll((n) => n.hasAttribute("data-dashboard-toolbar"))).toHaveLength(0);
    expect(container.findAll((n) => n.hasAttribute("data-dashboard-status"))).toHaveLength(0);
    expect(container.textContent).not.toContain("세션:");
    expect(container.textContent).not.toContain("sess-ui");
    expect(container.textContent).not.toContain("실시간");
    expect(container.findAll((n) => n.tagName === "INPUT")).toHaveLength(0);

    const buttons = container.findAll((n) => n.tagName === "BUTTON");
    expect(buttons.find((b) => b.textContent.includes("터미널 포커스"))).toBeUndefined();
    expect(buttons.find((b) => b.textContent.includes("터미널 열기"))).toBeUndefined();
    expect(buttons.find((b) => b.textContent.includes("따라가기"))).toBeUndefined();

    // Compact status badge shows only for connecting/resyncing/error/closed.
    const linkErr = makeFakeLink();
    await act(async () => {
      stream.attach(linkErr.link, "noise-loopback");
      stream.close();
    });
    expect(container.findAll((n) => n.hasAttribute("data-dashboard-status"))).toHaveLength(1);
    expect(container.textContent).toContain("연결 종료");

    const linkReopen = makeFakeLink();
    await act(async () => {
      stream.attach(linkReopen.link, "noise-loopback");
      linkReopen.pushFrame({ t: "snapshot", epoch: 2, seq: 1, snapshot: makeSnapshot(3, "재연결 후 작업") });
    });
    expect(container.findAll((n) => n.hasAttribute("data-dashboard-status"))).toHaveLength(0);

    // Wheel pauses follow; pointer leaving resumes follow automatically when not focused inside.
    const todoScroller = container.findAll((n) => n.getAttribute("data-scroll-role") === "todo")[0];
    expect(todoScroller).toBeDefined();
    await act(async () => {
      todoScroller?.dispatchEvent({ type: "wheel", deltaY: 120, bubbles: true });
    });
    expect(container.findAll((n) => n.getAttribute("data-follow") === "off")).toHaveLength(1);

    const paneEl = container.findAll((n) => n.hasAttribute("data-dashboard-pane"))[0];
    expect(paneEl).toBeDefined();
    await act(async () => {
      paneEl?.dispatchEvent({ type: "pointerout", relatedTarget: terminalSentinel, bubbles: true });
      paneEl?.dispatchEvent({ type: "mouseout", relatedTarget: terminalSentinel, bubbles: true });
    });
    expect(container.findAll((n) => n.getAttribute("data-follow") === "on")).toHaveLength(1);

    // Focus inside pauses follow; pointerleave alone keeps paused while focused; blur leaving resumes follow.
    const roleSection = container.findAll((n) => n.getAttribute("data-dashboard-role") === "todo")[0];
    expect(roleSection).toBeDefined();
    await act(async () => {
      roleSection?.dispatchEvent({ type: "focusin", target: roleSection, bubbles: true });
    });
    expect(container.findAll((n) => n.getAttribute("data-follow") === "off")).toHaveLength(1);

    await act(async () => {
      paneEl?.dispatchEvent({ type: "pointerout", relatedTarget: terminalSentinel, bubbles: true });
      paneEl?.dispatchEvent({ type: "mouseout", relatedTarget: terminalSentinel, bubbles: true });
    });
    expect(container.findAll((n) => n.getAttribute("data-follow") === "off")).toHaveLength(1);

    await act(async () => {
      roleSection?.dispatchEvent({ type: "focusout", target: roleSection, relatedTarget: terminalSentinel, bubbles: true });
    });
    expect(container.findAll((n) => n.getAttribute("data-follow") === "on")).toHaveLength(1);

    await act(async () => {
      setWebLocalePreference("en");
      root.render(
        <DashboardPane
          binding={BINDING}
          stream={stream}
          actions={actions}
          tab="tab-1"
          pane="pane-dash"
          terminalAddress="other-host/t99"
          liveTerminals={[LIVE_TERMINAL]}
          viewportWidth={390}
          storage={storage}
        />,
      );
    });

    const phonePaneEl = container.findAll((n) => n.hasAttribute("data-dashboard-pane"))[0];
    expect(phonePaneEl?.getAttribute("data-follow")).toBe("on");
    expect(phonePaneEl?.getAttribute("data-layout")).toBe("phone-tabs");
    expect(container.textContent).not.toContain("Follow");
    expect(container.textContent).not.toContain("Focus terminal");
    expect(container.textContent).not.toContain("Open terminal");
  });
});
