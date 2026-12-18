import { ToastProvider } from "@doriface/ui";
import { WTerm } from "@wterm/dom";
import { expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createDomHarness } from "../../../../packages/ui/src/components/scroll-area-test-harness.ts";
import { runAction } from "../keys/dispatcher.ts";
import { useTerminalActions } from "../terminal/use-terminal-actions.ts";
import { availableActions } from "./shell-actions.ts";
import { noop } from "./shell-actions.fixture.ts";

test.each(["desktop", "phone"] as const)(
  "%s: the palette's terminal.search reaches only the focused terminal's handler through runAction",
  async (shell) => {
    const dom = createDomHarness();
    const root = createRoot(document.createElement("div"));
    const opened: string[] = [];
    const sent: unknown[] = [];

    function Pane({ name }: { readonly name: "background" | "detached" | "focused" }) {
      const input = {
        typed: (data: unknown) => void sent.push([name, data]),
        typedLater: noop,
        typedLate: noop,
        pasteFiles: noop,
      };
      const terminal = name === "detached" ? null : WTerm.prototype;
      useTerminalActions(terminal, input, name !== "background", true, () => opened.push(name));
      return null;
    }

    try {
      await act(async () =>
        root.render(
          <ToastProvider>
            <Pane name="background" />
            <Pane name="detached" />
            <Pane name="focused" />
          </ToastProvider>,
        ),
      );
      const search = availableActions(shell, true).find(({ id }) => id === "terminal.search");
      expect(runAction(search?.id ?? "")).toBe(true);
      expect(opened).toEqual(["focused"]);
      expect(sent).toEqual([]);
    } finally {
      await act(async () => root.unmount());
      dom.teardown();
    }
    expect(runAction("terminal.search")).toBe(false);
  },
);
