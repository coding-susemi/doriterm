import type { HostStartFailure } from "./bridge.ts";
import { panelsRuntimeT } from "../i18n/catalogs/panels-runtime.ts";

export interface HostStartCopy {
  readonly cause: string;
  readonly next: string;
  /** Set when installing herdr-core is the fix. */
  readonly install?: true;
}

export const HERDR_CORE_URL = "https://github.com/herdrdev/herdr-core";

const listOf = (items: readonly string[]): string =>
  items.length === 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;

const again = () => panelsRuntimeT("host-start-copy.if-it-keeps-happening-details-shows-what-the");

/** The words for a failed start, from its code alone: the host's own output stays behind Details. */
export function hostStartCopy(failure: HostStartFailure): HostStartCopy {
  const { path, address, searched } = failure;
  switch (failure.code) {
    case "hc-binary-missing":
      return path === undefined || !/[\\/]/.test(path)
        ? {
            cause: panelsRuntimeT("host-start-copy.herdr-core-was-not-found-on-this-computer"),
            // The folders the shell searched on this platform; a desktop app started from the Dock or Start menu reads no
            // HC_BIN, so installing into one of them is the step that works.
            next:
              searched === undefined || searched.length === 0
                ? panelsRuntimeT("host-start-copy.doriterm-looks-for-hc-on-your-path-install")
                : panelsRuntimeT("host-start-copy.doriterm-looks-for-hc-on-your-path-and", { paths: listOf(searched) }),
            install: true,
          }
        : {
            cause: panelsRuntimeT("host-start-copy.herdr-core-was-not-found-at-path", { path }),
            next: panelsRuntimeT("host-start-copy.install-herdr-core-there-or-point-hc-bin"),
            install: true,
          };
    case "hc-version-failed":
      return failure.version !== undefined
        ? {
            cause: panelsRuntimeT("host-start-copy.path-is-herdr-core-version-older-than-doriterm", {
              path: path ?? "hc",
              version: failure.version,
            }),
            next: panelsRuntimeT("host-start-copy.update-herdr-core-or-point-hc-bin-at"),
            install: true,
          }
        : {
            cause: panelsRuntimeT("host-start-copy.path-did-not-answer-as-herdr-core", { path: path ?? "hc" }),
            next: panelsRuntimeT("host-start-copy.install-or-update-herdr-core-or-point-hc"),
            install: true,
          };
    case "permission-denied":
      return path !== undefined
        ? {
            cause: panelsRuntimeT("host-start-copy.doriterm-may-not-run-path", { path }),
            next: panelsRuntimeT("host-start-copy.make-the-file-executable-or-point-hc-bin"),
          }
        : {
            cause: panelsRuntimeT("host-start-copy.doriterm-may-not-listen-on-address", {
              address: address ?? panelsRuntimeT("host-start-copy.its-port"),
            }),
            next: panelsRuntimeT("host-start-copy.retry-details", { details: again() }),
          };
    case "port-in-use":
      return {
        cause: panelsRuntimeT("host-start-copy.address-is-already-in-use", {
          address: address ?? panelsRuntimeT("host-start-copy.host-port"),
        }),
        next: panelsRuntimeT("host-start-copy.close-the-program-using-it-then-retry"),
      };
    case "already-running":
      return {
        cause: panelsRuntimeT("host-start-copy.another-doriterm-host-is-already-running-on-this"),
        next: panelsRuntimeT("host-start-copy.quit-it-another-doriterm-window-or-doriface-host"),
      };
    case "host-spawn-failed":
      return {
        cause: panelsRuntimeT("host-start-copy.doriterm-could-not-run-its-host-program"),
        next: panelsRuntimeT("host-start-copy.reinstall-doriterm-then-retry-if-it-keeps-happening"),
      };
    case "host-timeout":
      return {
        cause: panelsRuntimeT("host-start-copy.the-host-took-too-long-to-start"),
        next: panelsRuntimeT("host-start-copy.retry-details", { details: again() }),
      };
    default:
      return {
        cause: panelsRuntimeT("host-start-copy.the-host-stopped-while-it-was-starting"),
        next: panelsRuntimeT("host-start-copy.retry-details", { details: again() }),
      };
  }
}
