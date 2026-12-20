// oxlint-disable effecttsgo/global-console -- Installed from main.ts before any Effect runtime exists.
// microcode: blocks upstream phone-home endpoints (@t3tools/shared/fork/phoneHomeDenylist) for
// Chromium requests on the default session: app windows, spellchecker dictionary downloads and
// main-process `net` calls. The server's guard cannot see these, because they never go through
// Node's sockets. Preview browser tabs use their own partitions and stay unfiltered, so a user can
// still open these sites on purpose.
import * as Electron from "electron";

import {
  deniedEgressRule,
  EGRESS_DENYLIST,
  type EgressRule,
} from "@t3tools/shared/fork/phoneHomeDenylist";

const SCHEMES = ["http", "https", "ws", "wss"] as const;

/**
 * Chromium match patterns for every denylisted host, so other requests never reach the handler.
 * Path prefixes are checked by `deniedEgressRule`, which is case-insensitive where patterns are not.
 */
export function egressGuardUrlPatterns(): ReadonlyArray<string> {
  const hosts = new Set(
    EGRESS_DENYLIST.map((rule) => (rule.subdomains === true ? `*.${rule.host}` : rule.host)),
  );
  return [...hosts].flatMap((host) => SCHEMES.map((scheme) => `${scheme}://${host}/*`));
}

/** The rule that denies a request to `url`, if any. */
export function deniedRequestRule(url: string): EgressRule | undefined {
  const parsed = URL.parse(url);
  return parsed === null ? undefined : deniedEgressRule(parsed);
}

function logOncePerHost(): (rule: EgressRule, url: string) => void {
  const logged = new Set<string>();
  return (rule, url) => {
    const host = URL.parse(url)?.host ?? url;
    const key = `${rule.id} ${host}`;
    if (logged.has(key)) return;
    logged.add(key);
    console.warn(`[microcode] egress guard blocked ${host} (${rule.id}: ${rule.reason})`);
  };
}

/** Cancels denied requests on `session`; the request fails like a blocked network call. */
export function installDesktopEgressGuard(
  session: Pick<Electron.Session, "webRequest">,
  report: (rule: EgressRule, url: string) => void = logOncePerHost(),
): void {
  session.webRequest.onBeforeRequest(
    { urls: [...egressGuardUrlPatterns()] },
    (details, callback) => {
      const rule = deniedRequestRule(details.url);
      if (rule !== undefined) report(rule, details.url);
      callback(rule === undefined ? {} : { cancel: true });
    },
  );
}

/**
 * Installs the guard on the default session once Electron is ready. Call it from the main entry
 * before anything else awaits readiness, so it runs before any window loads.
 */
export function installDesktopEgressGuardWhenReady(): void {
  void Electron.app
    .whenReady()
    .then(() => installDesktopEgressGuard(Electron.session.defaultSession))
    // An invalid match pattern throws here; say so instead of running unguarded in silence.
    .catch((error: unknown) => {
      console.error("[microcode] egress guard was not installed:", error);
    });
}
