import type { HcConnection } from "@doriface/client";
import { WaitingKeysCard, useLocale } from "@doriface/ui";
import { useEffect, useState, useSyncExternalStore } from "react";
import { type MirroredScreen, mirroredScreen, onMirroredScreen } from "../terminal/mirrored-screens.ts";
import { latestPress, promptLine, waitingKeys } from "./waiting-keys.ts";

export const PROMPT_LINE_THROTTLE_MS = 220;

export interface PromptClock {
  readonly now: () => number;
  readonly schedule: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly cancel: (id: ReturnType<typeof setTimeout>) => void;
}

const DEFAULT_CLOCK: PromptClock = {
  now: () => Date.now(),
  schedule: (fn, ms) => setTimeout(fn, ms),
  cancel: (id) => clearTimeout(id),
};

export function subscribePromptLine(
  screen: Pick<MirroredScreen, "text" | "cursorRow" | "onWritten">,
  onChange: (line: string | undefined) => void,
  clock: PromptClock = DEFAULT_CLOCK,
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastReadAt = clock.now();
  let lastLine = promptLine(screen.text(), screen.cursorRow());
  onChange(lastLine);

  const sample = () => {
    if (stopped) return;
    lastReadAt = clock.now();
    const next = promptLine(screen.text(), screen.cursorRow());
    if (next !== lastLine) {
      lastLine = next;
      onChange(next);
    }
  };

  const stopWritten = screen.onWritten(() => {
    if (stopped || timer !== undefined) return;
    const elapsed = clock.now() - lastReadAt;
    if (elapsed >= PROMPT_LINE_THROTTLE_MS) {
      sample();
      return;
    }
    timer = clock.schedule(() => {
      timer = undefined;
      sample();
    }, PROMPT_LINE_THROTTLE_MS - elapsed);
  });

  return () => {
    stopped = true;
    stopWritten();
    if (timer !== undefined) {
      clock.cancel(timer);
      timer = undefined;
    }
  };
}

function usePromptLine(address: string): string | undefined {
  const screen = useSyncExternalStore(
    (changed) => onMirroredScreen(address, changed),
    () => mirroredScreen(address),
  );
  const [line, setLine] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (screen === undefined) {
      setLine(undefined);
      return undefined;
    }
    return subscribePromptLine(screen, setLine);
  }, [screen]);
  return line;
}

/**
 * The answer card for a terminal whose agent waits on a person with no dialog to draw (#1527), in the answer card's
 * family (#3269): each tap presses exactly that key in the terminal and nothing else, and shows on the key until the
 * agent draws again; the card goes once the agent stops waiting. When the latest press fails the card says so, and it
 * can be tapped again.
 */
export function WaitingKeysStrip({ connection, address }: { connection: HcConnection; address: string }) {
  const locale = useLocale();
  const [failed, setFailed] = useState(false);
  const [pressed, setPressed] = useState<string | undefined>(undefined);
  const [send] = useState(() => latestPress(setFailed));
  const prompt = usePromptLine(address);
  const press = (key: string) => {
    setPressed(key);
    const stop = mirroredScreen(address)?.onWritten(() => {
      stop?.();
      setPressed((now) => (now === key ? undefined : now));
    });
    send(() => connection.call("terminal.keys", { terminal: address, keys: [key] }));
  };
  return (
    <WaitingKeysCard
      data-waiting-keys={address}
      prompt={prompt}
      keys={waitingKeys(locale)}
      pressed={pressed}
      failed={failed}
      onPress={press}
      className="pointer-events-auto w-full max-w-2xl"
    />
  );
}
