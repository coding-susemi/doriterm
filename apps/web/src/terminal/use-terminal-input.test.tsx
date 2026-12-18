import { HcConnection } from "@doriface/client";
import { ToastProvider } from "@doriface/ui";
import { expect, test } from "bun:test";
import { act, createRef, startTransition, Suspense, use, useImperativeHandle } from "react";
import { createRoot } from "react-dom/client";
import { FakeCore } from "../../../../packages/client/src/testing/fake-core.ts";
import { HELLO_REPLY_LINE } from "../../../../packages/client/src/testing/fixtures.ts";
import { createDomHarness } from "../../../../packages/ui/src/components/scroll-area-test-harness.ts";
import { useTerminalInput } from "./use-terminal-input.ts";

test("a key queued during a suspended switch sizes and predicts only on the visible terminal", async () => {
  const dom = createDomHarness();
  const core = new FakeCore();
  const opening = HcConnection.open(core.client);
  await core.waitHello();
  core.push(`${HELLO_REPLY_LINE}\n`);
  const connection = await opening;
  const container = document.createElement("div");
  const root = createRoot(container);
  const calls: string[] = [];
  const switching = Promise.withResolvers<void>();
  const stream = { current: null };
  const typeA = createRef<() => void>();

  function Terminal({ address, wait }: { readonly address: string; readonly wait?: Promise<void> | undefined }) {
    const input = useTerminalInput({
      address,
      connection,
      handle: { current: null },
      wt: null,
      stream,
      typesComposition: false,
      transformInput: undefined,
      inputStarts: () => calls.push(`size ${address}`),
      predict: { current: () => calls.push(`predict ${address}`) },
    });
    useImperativeHandle(typeA, () => () => input.typed("a"), [input]);
    if (wait) use(wait);
    return null;
  }

  const render = (address: string, wait?: Promise<void>) =>
    root.render(
      <ToastProvider>
        <Suspense fallback={null}>
          <Terminal address={address} wait={wait} />
        </Suspense>
      </ToastProvider>,
    );

  try {
    await act(async () => render("t1"));
    await act(async () => startTransition(() => render("t2", switching.promise)));
    typeA.current?.();
    await act(async () => switching.resolve());
    typeA.current?.();
    expect(calls).toEqual(["size t1", "predict t1", "size t2", "predict t2"]);
  } finally {
    await act(async () => root.unmount());
    connection.close();
    dom.teardown();
  }
});
