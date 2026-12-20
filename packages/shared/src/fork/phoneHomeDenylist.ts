// microcode: the one list of upstream phone-home endpoints Microcode must never contact. The server
// and desktop egress guards block them at runtime, and scripts/fork/check-no-phone-home.ts fails
// builds that name them. fork/check-fork.sh parses this text; the build check runs it with plain
// Node, so no imports.

export interface EgressRule {
  readonly id: string;
  readonly reason: string;
  /** Matches this host, and every host under it when `subdomains` is set. */
  readonly host: string;
  readonly subdomains?: boolean;
  /** Only paths equal to this prefix or continuing it with `/` (case-insensitive). */
  readonly pathPrefix?: string;
  /**
   * False when vendor SDK bundles name the host even though Microcode turns the feature off,
   * so its presence in a build is not evidence of a call.
   */
  readonly checkBuilds?: boolean;
}

export const EGRESS_DENYLIST: ReadonlyArray<EgressRule> = [
  {
    id: "t3-infrastructure",
    reason: "T3\u0020analytics ingest, relay, hosted app and sign-in",
    host: "t3.codes",
    subdomains: true,
  },
  { id: "posthog", reason: "product analytics", host: "posthog.com", subdomains: true },
  { id: "axiom", reason: "relay and mobile telemetry", host: "axiom.co", subdomains: true },
  { id: "expo-updates", reason: "upstream's over-the-air update project", host: "u.expo.dev" },
  {
    id: "clerk-telemetry",
    reason: "Clerk SDK telemetry (disabled on every ClerkProvider)",
    host: "clerk-telemetry.com",
    subdomains: true,
    checkBuilds: false,
  },
  {
    id: "google-favicons",
    reason: "sends linked hostnames to Google",
    host: "t2.gstatic.com",
    pathPrefix: "/faviconV2",
  },
  {
    id: "google-favicons",
    reason: "sends linked hostnames to Google",
    host: "www.google.com",
    pathPrefix: "/s2/favicons",
  },
  {
    id: "upstream-releases",
    reason: "would install upstream T3\u0020Code binaries",
    host: "github.com",
    pathPrefix: "/pingdotgg/t3code/releases",
  },
  {
    id: "upstream-releases",
    reason: "would install upstream T3\u0020Code binaries",
    host: "api.github.com",
    pathPrefix: "/repos/pingdotgg/t3code/releases",
  },
  {
    id: "upstream-npm-package",
    reason: "upstream's `t3` npm release lookup",
    host: "registry.npmjs.org",
    pathPrefix: "/t3",
  },
];

/**
 * Build-check hits that are not calls: links a person may open, and identities that never
 * become a request. Matched against the text around each hit.
 */
export const BUILD_CHECK_ALLOWLIST: ReadonlyArray<{
  readonly reason: string;
  readonly pattern: RegExp;
}> = [
  {
    reason: "documentation and legal links",
    pattern:
      /https?:\/\/t3\.codes(?:\/(?:docs(?:\/[\w./#-]*)?|download|mobile|privacy-policy|terms-of-service(?:#[\w-]*)?))?(?![\w.-]|\/[\w])/,
  },
  { reason: "JSON schema id for t3.json", pattern: /https:\/\/t3\.codes\/schema\/t3\.json/ },
  { reason: "git commit author email", pattern: /noreply@t3\.codes/ },
  // Literals the fork rewrites at runtime or never calls; the egress guard still blocks them.
  { reason: "GNOME extension uuid, not a host", pattern: /snap-shot@t3\.codes/ },
  {
    reason: "triage playbook prose, swapped for the fork's host in triagePrompt.ts",
    pattern: /the website \(app\.t3\.codes\), the|replaceAll\(["'`]app\.t3\.codes["'`]/,
  },
  {
    reason: "remote install hint, rewritten by forkRemoteIdentity in packages/ssh tunnel.ts",
    pattern: /install \w+ %s on it with https:\/\/t3\.codes\/install\.sh/,
  },
  {
    reason: "npm lookup kept only for upstream's tests; npmRelease.ts's layer never calls it",
    pattern: /\.get\(`https:\/\/registry\.npmjs\.org\/t3\/\$\{\w+\}`\)/,
  },
  {
    // The server bundle carries EGRESS_DENYLIST itself; its `reason, host` pairs are not calls.
    reason: "this denylist's own rules",
    pattern: new RegExp(
      `\\breason:\\s*(["'\`])(?:(?!\\1).){1,200}\\1,\\s*host:\\s*(["'\`])(?:${EGRESS_DENYLIST.map(
        (rule) => rule.host.replaceAll(".", "\\."),
      ).join("|")})\\2`,
    ),
  },
];

const normalizeHost = (host: string) => host.toLowerCase().replace(/\.$/, "");

const hostMatches = (rule: EgressRule, host: string) =>
  host === rule.host || (rule.subdomains === true && host.endsWith(`.${rule.host}`));

const pathMatches = (prefix: string, path: string) => {
  const lowerPath = path.toLowerCase();
  const lowerPrefix = prefix.toLowerCase();
  return lowerPath === lowerPrefix || lowerPath.startsWith(`${lowerPrefix}/`);
};

/** The rule that denies a request to `url`, if any. */
export function deniedEgressRule(url: URL): EgressRule | undefined {
  const host = normalizeHost(url.hostname);
  return EGRESS_DENYLIST.find(
    (rule) =>
      hostMatches(rule, host) &&
      (rule.pathPrefix === undefined || pathMatches(rule.pathPrefix, url.pathname)),
  );
}

/** The rule that denies every connection to `host`; path-scoped rules need the full URL. */
export function deniedEgressHost(host: string): EgressRule | undefined {
  const normalized = normalizeHost(host);
  return EGRESS_DENYLIST.find(
    (rule) => rule.pathPrefix === undefined && hostMatches(rule, normalized),
  );
}
