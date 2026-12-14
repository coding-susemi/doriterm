import { settingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import type { ConnectionPath } from "../connection/connect.ts";
import type { DirectReason } from "../connection/direct-attempt.ts";
import { directPathAvailable } from "../connection/direct-switch.ts";

/** Each reason a direct attempt can fail, in the words that say what happened; every variant is named so none falls back. */
function getReasons(): Readonly<Record<DirectReason, string>> {
  return {
    blocked: settingsExtraT("session-path.this-page-may-not-open-a-direct"),
    "unusable-address": settingsExtraT("session-path.the-saved-direct-address-is-not-usable"),
    "no-answer": settingsExtraT("session-path.the-direct-link-did-not-answer-so"),
    "could-not-connect": settingsExtraT("session-path.the-direct-link-could-not-be-opened"),
    "authentication-failed": settingsExtraT("session-path.the-direct-link-failed-its-security-check"),
  };
}

/** The same carried path in one word, for the phone header's route chip; the long label is its tooltip. */
export function sessionPathWord(path: ConnectionPath, directPath: boolean = directPathAvailable()): string {
  if (path === "loopback") return settingsExtraT("session-path.local");
  return directPath && path === "direct" ? settingsExtraT("session-path.direct") : settingsExtraT("session-path.relay");
}

/**
 * The session as it is actually carried, not the route as configured: the connection line says what is set up, and only
 * this says what happened (#768).
 *
 * Only the desktop shell with the direct path switched on can have run a direct attempt (#1381 §8, #2070), so only it
 * names a direct path or a reason direct did not carry the session; every other session is the relay's, whatever an
 * older settings file holds.
 */
export function sessionPathLabel(
  path: ConnectionPath,
  directReason?: DirectReason,
  directPath: boolean = directPathAvailable(),
): string {
  if (!directPath)
    return path === "loopback"
      ? settingsExtraT("session-path.on-this-computer")
      : settingsExtraT("session-path.through-the-relay");
  switch (path) {
    case "direct":
      return settingsExtraT("session-path.direct-to-this-host-on-this-network");
    case "loopback":
      return settingsExtraT("session-path.on-this-computer");
    case "relay":
      return directReason === undefined ? settingsExtraT("session-path.through-the-relay") : getReasons()[directReason];
  }
}
