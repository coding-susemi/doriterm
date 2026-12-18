import { HcConnection } from "@doriface/client";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { act, type ReactNode, useRef } from "react";
import { createRoot } from "react-dom/client";
import { FakeCore } from "../../../../packages/client/src/testing/fake-core.ts";
import { HELLO_REPLY_LINE } from "../../../../packages/client/src/testing/fixtures.ts";
import { CLAUDE_PROMPT_SCREEN } from "../../../../packages/protocol/src/testing/approval-screens.ts";
import { CLAUDE_BLOCKED, terminalAt } from "../../../../packages/protocol/src/testing/approval-terminal.ts";
import { createDomHarness } from "../../../../packages/ui/src/components/scroll-area-test-harness.ts";
import { connectionStore } from "../connection/store.ts";
import { type MirroredScreen, shareScreen } from "../terminal/mirrored-screens.ts";
import { useHeldGrid } from "../terminal/use-held-grid.ts";
import type { Session } from "../workspace/model.ts";
import { ApprovalOverlay } from "./approval-overlay.tsx";
import { PROMPT_LINE_THROTTLE_MS, type PromptClock, subscribePromptLine } from "./waiting-keys-strip.tsx";

const findByAttr = (root: Element, attr: string): Element[] => {
  const found: Element[] = [];
  const walk = (el: Element) => {
    if (el.hasAttribute(attr)) found.push(el);
    for (const child of Array.from(el.children)) walk(child);
  };
  walk(root);
  return found;
};

async function openFakeConnection() {
  const core = new FakeCore();
  const opening = HcConnection.open(core.client);
  await core.waitHello();
  core.push(`${HELLO_REPLY_LINE}\n`);
  const connection = await opening;
  return { core, connection };
}

function fakeScreen(initialText: string, initialRow: number) {
  let currentText = initialText;
  let currentRow: number | undefined = initialRow;
  let textReads = 0;
  const listeners = new Set<() => void>();
  const screen: MirroredScreen = {
    text: () => {
      textReads += 1;
      return currentText;
    },
    cursorRow: () => currentRow,
    idle: () => Promise.resolve(),
    onWritten: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    screen,
    get textReads() {
      return textReads;
    },
    write(nextText: string, nextRow: number | undefined = currentRow) {
      currentText = nextText;
      currentRow = nextRow;
      for (const listener of listeners) listener();
    },
  };
}

const installDom = () => {
  const dom = createDomHarness();
  const prevHTMLElement = Reflect.get(globalThis, "HTMLElement");
  const prevWinHTMLElement = Reflect.get(window, "HTMLElement");
  const FakeHTMLElement = document.createElement("div").constructor;
  Reflect.set(globalThis, "HTMLElement", FakeHTMLElement);
  Reflect.set(window, "HTMLElement", FakeHTMLElement);
  Reflect.set(document, "createElementNS", (_ns: string, tag: string) => document.createElement(tag));
  return {
    teardown: () => {
      if (prevHTMLElement === undefined) Reflect.deleteProperty(globalThis, "HTMLElement");
      else Reflect.set(globalThis, "HTMLElement", prevHTMLElement);
      if (prevWinHTMLElement === undefined) Reflect.deleteProperty(window, "HTMLElement");
      else Reflect.set(window, "HTMLElement", prevWinHTMLElement);
      dom.teardown();
    },
  };
};

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

describe("ApprovalOverlay desktop vs softKeyboard waiting keys & useHeldGrid", () => {
  test("desktop blocked terminal without structured dialog omits WaitingKeysStrip and keeps useHeldGrid unheld", async () => {
    const dom = installDom();
    const { connection } = await openFakeConnection();
    const entriesSpy = spyOn(connectionStore, "entries").mockReturnValue([
      {
        id: "local",
        name: "local",
        isLocal: true,
        state: { phase: "open", connection, path: "direct" },
      } as never,
    ]);
    const stopScreen = shareScreen("t_desk", fakeScreen("Continue? [Y/n]", 0).screen);
    cleanups.push(() => {
      stopScreen();
      entriesSpy.mockRestore();
      connection.close();
      dom.teardown();
    });

    const host = document.createElement("div");
    const root = createRoot(host);
    const blocked: Session = terminalAt("t_desk", { state: "blocked", app: "senpi", kind: "question" });
    let capturedBelow: ReactNode = "unset";
    let capturedHeld = true;

    function PaneHarness({ below }: { readonly below: ReactNode }) {
      const paneRef = useRef<HTMLDivElement | null>(null);
      const held = useHeldGrid(null, paneRef, below);
      capturedBelow = below;
      capturedHeld = held.held;
      return (
        <div ref={paneRef} data-held-grid={held.held ? "" : undefined}>
          <div ref={held.ref}>{below}</div>
        </div>
      );
    }

    try {
      await act(async () =>
        root.render(
          <ApprovalOverlay
            connection={connection}
            terminal={blocked}
            output={(below) => <PaneHarness below={below} />}
          />,
        ),
      );

      expect(capturedBelow).toBeNull();
      expect(capturedHeld).toBe(false);
      expect(findByAttr(host, "data-waiting-keys")).toHaveLength(0);
      expect(findByAttr(host, "data-held-grid")).toHaveLength(0);
    } finally {
      await act(async () => root.unmount());
    }
  });

  test("mobile softKeyboard=true blocked terminal still mounts WaitingKeysStrip", async () => {
    const dom = installDom();
    const { connection } = await openFakeConnection();
    const entriesSpy = spyOn(connectionStore, "entries").mockReturnValue([
      {
        id: "local",
        name: "local",
        isLocal: true,
        state: { phase: "open", connection, path: "direct" },
      } as never,
    ]);
    const stopScreen = shareScreen("t_phone", fakeScreen("Proceed? [Y/n]", 0).screen);
    cleanups.push(() => {
      stopScreen();
      entriesSpy.mockRestore();
      connection.close();
      dom.teardown();
    });

    const host = document.createElement("div");
    const root = createRoot(host);
    const blocked: Session = terminalAt("t_phone", { state: "blocked", app: "senpi", kind: "question" });
    let capturedHeld = false;

    function PaneHarness({ below }: { readonly below: ReactNode }) {
      const paneRef = useRef<HTMLDivElement | null>(null);
      const held = useHeldGrid(null, paneRef, below);
      capturedHeld = held.held;
      return (
        <div ref={paneRef} data-held-grid={held.held ? "" : undefined}>
          <div ref={held.ref}>{below}</div>
        </div>
      );
    }

    try {
      await act(async () =>
        root.render(
          <ApprovalOverlay
            connection={connection}
            terminal={blocked}
            softKeyboard
            output={(below) => <PaneHarness below={below} />}
          />,
        ),
      );

      expect(capturedHeld).toBe(true);
      expect(findByAttr(host, "data-waiting-keys")).toHaveLength(1);
      expect(findByAttr(host, "data-held-grid")).toHaveLength(1);
    } finally {
      await act(async () => root.unmount());
    }
  });

  test("desktop blocked terminal still mounts explicit structured ApprovalBanner when Claude dialog is present", async () => {
    const dom = installDom();
    const { core, connection } = await openFakeConnection();
    const entriesSpy = spyOn(connectionStore, "entries").mockReturnValue([
      {
        id: "local",
        name: "local",
        isLocal: true,
        state: { phase: "open", connection, path: "direct" },
      } as never,
    ]);
    cleanups.push(() => {
      entriesSpy.mockRestore();
      connection.close();
      dom.teardown();
    });

    const host = document.createElement("div");
    const root = createRoot(host);
    const blocked = terminalAt("t_claude", CLAUDE_BLOCKED);
    const reply = async (method: string, result: unknown) => {
      const { id } = await core.waitRequest(method);
      core.pushFrame(0, 0, JSON.stringify({ id, jsonrpc: "2.0", result }));
    };

    try {
      await act(async () =>
        root.render(<ApprovalOverlay connection={connection} terminal={blocked} output={(below) => <div>{below}</div>} />),
      );
      await act(async () => {
        await reply("terminal.get", blocked);
        await reply("terminal.read", { text: CLAUDE_PROMPT_SCREEN, complete: true, how: "screen" });
      });

      expect(findByAttr(host, "data-waiting-keys")).toHaveLength(0);
      expect(findByAttr(host, "data-approval")).toHaveLength(1);
    } finally {
      await act(async () => root.unmount());
    }
  });
});

describe("subscribePromptLine throttling", () => {
  test("coalesces burst writes within PROMPT_LINE_THROTTLE_MS into initial read plus one trailing flush and cancels on unsubscribe", () => {
    let now = 1000;
    let nextId = 1;
    const timers = new Map<number, { at: number; fn: () => void }>();
    const clock: PromptClock = {
      now: () => now,
      schedule: (fn, ms) => {
        const id = nextId++;
        timers.set(id, { at: now + ms, fn });
        return id as unknown as ReturnType<typeof setTimeout>;
      },
      cancel: (id) => {
        timers.delete(id as unknown as number);
      },
    };
    const advance = (ms: number) => {
      now += ms;
      for (const [id, entry] of Array.from(timers.entries())) {
        if (entry.at <= now) {
          timers.delete(id);
          entry.fn();
        }
      }
    };

    const fake = fakeScreen("Initial prompt?", 0);
    const emitted: (string | undefined)[] = [];
    const stop = subscribePromptLine(fake.screen, (line) => emitted.push(line), clock);

    expect(fake.textReads).toBe(1);
    expect(emitted).toEqual(["Initial prompt?"]);

    for (let i = 1; i <= 20; i += 1) {
      now += 5;
      fake.write(`Streaming chunk ${i}?`, 0);
    }
    expect(fake.textReads).toBe(1);
    expect(timers.size).toBe(1);

    advance(PROMPT_LINE_THROTTLE_MS);
    expect(fake.textReads).toBe(2);
    expect(emitted).toEqual(["Initial prompt?", "Streaming chunk 20?"]);

    now += 10;
    fake.write("After unsubscribe?", 0);
    expect(timers.size).toBe(1);
    stop();
    expect(timers.size).toBe(0);

    advance(PROMPT_LINE_THROTTLE_MS * 2);
    expect(fake.textReads).toBe(2);
    expect(emitted).toEqual(["Initial prompt?", "Streaming chunk 20?"]);
  });
});
