import { Mic, Square, X } from "lucide-react";
import { useId, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "../lib/cn.ts";
import { useLocale, useUiT } from "../lib/i18n.ts";
import { Button } from "./button.tsx";
import { IconButton } from "./icon-button.tsx";
import { fieldLabelClass, inputClass } from "./input.tsx";
import { Notice } from "./notice.tsx";
import { Spinner } from "./spinner.tsx";
import { voiceErrorCopy, type VoiceError } from "./voice-copy.ts";
import { VoiceServerConsent } from "./voice-server-consent.tsx";

/**
 * unavailable: no recognizer here, with why. consent: before the browser's speech service hears anything (device:
 * on-device recognition is offered too). server-consent: before Apple's servers hear a language this Mac cannot
 * recognize on the device (the macOS app). preparing: the on-device language pack installs. listening: recording, with
 * what has been heard so far. transcribing: the speech ended or Done was pressed, the last words still owed. ready: the transcript, editable,
 * not yet typed. error: what went wrong and the next step, with the system's own error code where it gave one.
 */
export type VoiceState =
  | { readonly kind: "unavailable"; readonly why: string }
  | { readonly kind: "consent"; readonly device: boolean }
  | { readonly kind: "server-consent" }
  | { readonly kind: "preparing" }
  | { readonly kind: "listening"; readonly seconds: number; readonly heard: boolean; readonly text: string }
  | { readonly kind: "transcribing"; readonly seconds: number }
  | { readonly kind: "ready"; readonly transcript: string }
  | { readonly kind: "error"; readonly reason: VoiceError; readonly detail?: string };

export interface VoiceStripProps {
  readonly state: VoiceState;
  /** Where the text goes, e.g. "Claude Code". */
  readonly target: string;
  /** Recognition language as words, e.g. "Korean (South Korea)". */
  readonly language: string;
  /** Cancel, Close, Discard, Not now, and Escape anywhere in the strip. */
  readonly onCancel?: () => void;
  readonly onStop?: () => void;
  readonly onType?: () => void;
  readonly onRetry?: () => void;
  readonly onEdit?: (transcript: string) => void;
  readonly onAllow?: () => void;
  readonly onDevice?: () => void;
  /** The macOS app's question: Use Apple's servers, or Choose Soniox. */
  readonly onServer?: () => void;
  readonly onSoniox?: () => void;
  /** Moves focus into the transcript once it is ready, so it can be edited straight away. */
  readonly focusTranscript?: boolean;
  readonly className?: string;
  /** Placement from the screen, e.g. a margin that lifts the strip onto the soft keyboard. */
  readonly style?: CSSProperties;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
const WRAP_ACTIONS = "coarse:flex-wrap [&>div:last-child]:coarse:w-full [&>div:last-child]:coarse:justify-end";

/** Dictation for a terminal: docked where the key bar sits on phones, and under the focused pane on desktop. */
export function VoiceStrip(props: VoiceStripProps) {
  const locale = useLocale();
  const t = useUiT();
  const { state, target, language, onCancel, onStop, onType, onRetry, onEdit, onAllow, onDevice, className } = props;
  const focusTranscript = props.focusTranscript ?? false;
  const transcriptId = useId();
  const shell = cn(
    "flex shrink-0 flex-col gap-2 border-t border-border bg-chrome px-2 pt-2 pb-[max(0.5rem,var(--safe-bottom))]",
    className,
  );
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    onCancel?.();
  };
  const close = (label = t("voiceStrip.close")) => (
    <Button variant="ghost" size="sm" onClick={onCancel}>
      {label}
    </Button>
  );
  const frame = (body: ReactNode) => (
    <section
      aria-label={t("voiceStrip.aria", { target })}
      data-voice-strip={state.kind}
      className={shell}
      style={props.style}
      onKeyDown={onKeyDown}
    >
      {body}
    </section>
  );

  if (state.kind === "unavailable") {
    return frame(
      <Notice tone="info" title={t("voiceStrip.unavailable")} actions={close()} className={WRAP_ACTIONS}>
        {state.why}
      </Notice>,
    );
  }
  if (state.kind === "consent") {
    return frame(
      <Notice
        tone="info"
        title={t("voiceStrip.consentTitle")}
        className={WRAP_ACTIONS}
        actions={
          <>
            {close(t("voiceStrip.notNow"))}
            {state.device ? (
              <Button variant="secondary" size="sm" onClick={onDevice}>
                {t("voiceStrip.onDeviceOnly")}
              </Button>
            ) : null}
            <Button variant="primary" size="sm" onClick={onAllow}>
              {t("voiceStrip.allow")}
            </Button>
          </>
        }
      >
        {t("voiceStrip.consentBody")}
        {state.device ? t("voiceStrip.consentDeviceHint", { language }) : ""}
      </Notice>,
    );
  }
  if (state.kind === "server-consent") {
    return frame(
      <VoiceServerConsent
        language={language}
        className={WRAP_ACTIONS}
        {...(onCancel === undefined ? {} : { onCancel })}
        {...(props.onServer === undefined ? {} : { onServer: props.onServer })}
        {...(props.onSoniox === undefined ? {} : { onSoniox: props.onSoniox })}
      />,
    );
  }
  if (state.kind === "error") {
    const copy = voiceErrorCopy(state.reason, locale);
    return frame(
      <Notice
        tone={copy.tone}
        title={copy.title(language)}
        className={WRAP_ACTIONS}
        actions={
          <>
            {close()}
            {copy.retry ? (
              <Button variant="secondary" size="sm" onClick={onRetry}>
                {t("voiceStrip.tryAgain")}
              </Button>
            ) : null}
          </>
        }
      >
        {copy.body(language)}
        {state.detail === undefined ? null : (
          <span data-voice-detail className="mt-1 block text-muted-foreground">
            {t("voiceStrip.systemReported", { detail: state.detail })}
          </span>
        )}
      </Notice>,
    );
  }
  if (state.kind === "ready") {
    const typed = state.transcript.trim() !== "";
    return frame(
      <>
        <label className={cn("px-1", fieldLabelClass)} htmlFor={transcriptId}>
          {t("voiceStrip.transcriptLabel", { target })}
        </label>
        <p role="status" className="sr-only">
          {t("voiceStrip.transcriptReady", { target })}
        </p>
        <textarea
          id={transcriptId}
          rows={2}
          autoFocus={focusTranscript}
          value={state.transcript}
          onChange={(event) => onEdit?.(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && typed) onType?.();
          }}
          className={cn(inputClass, "h-auto resize-none py-1.5 leading-normal")}
        />
        <p className="px-1 text-prose text-pretty text-muted-foreground">{t("voiceStrip.transcriptHint")}</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel} className="coarse:flex-1">
            {t("voiceStrip.discard")}
          </Button>
          <Button variant="primary" size="sm" disabled={!typed} onClick={onType} className="coarse:flex-[2]">
            {t("voiceStrip.typeInto", { target })}
          </Button>
        </div>
      </>,
    );
  }
  const listening = state.kind === "listening";
  const status =
    state.kind === "preparing"
      ? t("voiceStrip.getting", { language })
      : listening
        ? t("voiceStrip.listening", { language })
        : t("voiceStrip.transcribing", { target });
  return frame(
    <>
      <p className="flex items-center justify-between px-1 text-prose text-muted-foreground">
        <span role="status">{status}</span>
        {state.kind === "preparing" ? null : (
          <span aria-hidden className="tabular-nums">
            {clock(state.seconds)}
          </span>
        )}
      </p>
      <div className="flex items-center gap-2">
        <IconButton label={t("voiceStrip.cancelDictation")} icon={<X />} size="md" onClick={onCancel} />
        <span className="flex min-h-(--control) min-w-0 flex-1 items-center gap-2.5 rounded-md bg-raised px-2.5 py-1">
          {listening ? (
            <span className="relative flex size-4 shrink-0 items-center justify-center">
              <Mic aria-hidden className="size-4 text-foreground" />
              <span
                aria-hidden
                data-voice-heard={state.heard}
                className={cn(
                  "absolute -top-0.5 -right-0.5 size-2 rounded-full",
                  state.heard ? "animate-pulse bg-destructive motion-reduce:animate-none" : "bg-muted-foreground",
                )}
              />
            </span>
          ) : (
            <span className="flex size-4 shrink-0 items-center justify-center">
              <Spinner />
            </span>
          )}
          <span
            className={cn("line-clamp-2 min-w-0 flex-1 text-base break-words", !listening && "text-muted-foreground")}
          >
            {listening ? state.text || t("voiceStrip.speakNow") : t("voiceStrip.turningIntoText")}
          </span>
        </span>
        {state.kind === "preparing" ? null : (
          <Button variant="primary" size="md" loading={!listening} onClick={onStop}>
            <Square aria-hidden className="fill-current" />
            {t("voiceStrip.done")}
          </Button>
        )}
      </div>
    </>,
  );
}
