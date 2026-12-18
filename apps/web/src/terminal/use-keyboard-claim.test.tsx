import type { WTerm } from "@wterm/react";
import { expect, test } from "bun:test";
import { act, createRef, startTransition, Suspense, use, useImperativeHandle } from "react";
import { createRoot } from "react-dom/client";
import { createDomHarness } from "../../../../packages/ui/src/components/scroll-area-test-harness.ts";
import { useKeyboardClaim } from "./use-keyboard-claim.ts";

test("an uncommitted keyboard claim cannot raise the phone keyboard when the terminal becomes ready", async () => {
  const dom = createDomHarness();
  const container = document.createElement("div");
  const root = createRoot(container);
  let focusCount = 0;
  const element = Object.assign(document.createElement("div"), { closest: () => null });
  const terminal = {
    element,
    focus: () => {
      focusCount += 1;
    },
  } as unknown as WTerm;
  const gate = Promise.withResolvers<void>();
  const readyAction = createRef<() => void>();

  function Pane({ wait }: { readonly wait?: Promise<void> | undefined }) {
    const { focusWhenFree } = useKeyboardClaim({ current: null }, true, wait !== undefined, true);
    useImperativeHandle(readyAction, () => () => focusWhenFree(terminal), [focusWhenFree]);
    if (wait) use(wait);
    return null;
  }

  const render = (wait?: Promise<void>) =>
    root.render(
      <Suspense fallback={null}>
        <Pane wait={wait} />
      </Suspense>,
    );

  try {
    await act(async () => render());
    await act(async () => startTransition(() => render(gate.promise)));
    readyAction.current?.();
    expect(focusCount).toBe(0);
    await act(async () => gate.resolve());
    readyAction.current?.();
    expect(focusCount).toBe(1);
  } finally {
    await act(async () => root.unmount());
    dom.teardown();
  }
});
