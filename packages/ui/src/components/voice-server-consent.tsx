import { useUiT } from "../lib/i18n.ts";
import { Button } from "./button.tsx";
import { Notice } from "./notice.tsx";

export interface VoiceServerConsentProps {
  /** Recognition language as words, e.g. "Korean (South Korea)". */
  readonly language: string;
  readonly className?: string;
  readonly onServer?: () => void;
  readonly onSoniox?: () => void;
  readonly onCancel?: () => void;
}

/**
 * The macOS app's one question before a language this Mac has no on-device recognizer for goes to Apple's servers: what
 * would leave the Mac, how to keep it here instead, and the three answers.
 */
export function VoiceServerConsent({ language, className, onServer, onSoniox, onCancel }: VoiceServerConsentProps) {
  const t = useUiT();
  return (
    <Notice
      tone="info"
      title={t("voiceConsent.title", { language })}
      {...(className === undefined ? {} : { className })}
      actions={
        <>
          <Button variant="ghost" size="sm" onClick={onCancel}>
            {t("voiceConsent.cancel")}
          </Button>
          <Button variant="secondary" size="sm" onClick={onSoniox}>
            {t("voiceConsent.soniox")}
          </Button>
          <Button variant="primary" size="sm" onClick={onServer}>
            {t("voiceConsent.server")}
          </Button>
        </>
      }
    >
      {t("voiceConsent.body", { language })}
    </Notice>
  );
}
