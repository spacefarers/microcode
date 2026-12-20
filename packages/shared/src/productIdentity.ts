/**
 * microcode: single source of truth for Microcode's identity and fork endpoints. Every value a
 * running app claims on the host differs from T3 Code's so both coexist; internal ids stay
 * upstream's. Keep it import-free: Node, browsers, React Native and app.config.ts all load it.
 */

export const PRODUCT_NAME = "Microcode";
/** The upstream "T3 Connect" relay feature. */
export const CONNECT_PRODUCT_NAME = "Microcode Connect";
/** @public Attribution line for notices; no source module imports it yet. */
export const UPSTREAM_ATTRIBUTION =
  "Microcode is an unofficial fork of T3 Code; not affiliated with T3 Tools, Inc.";

/** The CLI command and its launcher shim's file name (upstream: `t3`). */
export const CLI_COMMAND = "microcode";
/** The per-user home folder under `~` (upstream: `.t3`). */
export const STATE_DIR_NAME = ".microcode";
/** Default server and desktop backend port (upstream: 3773). */
export const DEFAULT_SERVER_PORT = 3883;

/** Custom URL schemes for desktop windows, pairing links and mobile deep links. */
export const URL_SCHEME = "microcode";
export const URL_SCHEME_DEV = "microcode-dev";
export const URL_SCHEME_PREVIEW = "microcode-preview";
/** Matches the protocol (`microcode:`, `microcode-dev:`, ...) of any app channel's scheme. */
export const URL_SCHEME_PROTOCOL_PATTERN = new RegExp(`^${URL_SCHEME}(?:-[a-z]+)?:$`);

/** Reverse-DNS id: Electron appId, Windows AppUserModelId, iOS bundle id, Android package. */
export const APP_ID = "com.spacefarers.microcode";
export const APP_ID_DEV = `${APP_ID}.dev`;
export const APP_ID_PREVIEW = `${APP_ID}.preview`;
/** Linux `.desktop` entry id and window class (upstream: `com.t3tools.T3Code`). */
export const LINUX_DESKTOP_ENTRY_ID = "com.spacefarers.Microcode";
/** Linux executable and package file name; distinct from the `microcode` CLI command. */
export const LINUX_EXECUTABLE_NAME = "microcode-desktop";
/** Electron userData folder names under the platform app-data directory. */
export const DESKTOP_USER_DATA_DIR_NAMES = {
  production: "microcode",
  development: "microcode-dev",
} as const;
/** Desktop artifact file name prefix (upstream: `T3-Code`). */
export const DESKTOP_ARTIFACT_NAME_PREFIX = "Microcode";

/** systemd unit and Task Scheduler names (upstream: `t3code`). */
export const SERVICE_NAME = "microcode";
/** launchd label; the `.service` suffix keeps it apart from the desktop bundle id. */
export const SERVICE_LAUNCHD_LABEL = `${APP_ID}.service`;

/** GitHub `owner/repo` for releases and issue links. Never upstream's `pingdotgg/t3code`. */
export const RELEASE_REPOSITORY = "spacefarers/microcode";
export const RELEASE_REPOSITORY_URL = `https://github.com/${RELEASE_REPOSITORY}`;
/**
 * Runtime override for where CLI release archives are downloaded (pinned runtime, self-update,
 * SSH bootstrap, npm launcher). Point it at the self-hosted release mirror.
 */
export const RELEASE_BASE_URL_ENV = "T3CODE_RELEASE_BASE_URL";
/** Public origin of the self-hosted web app and release mirror (served by Caddy on Lightsail). */
export const PUBLIC_APP_ORIGIN = "https://app.microcode.yangm.tech";
/**
 * Public origin of the self-hosted Microcode Connect relay. Build-time env may still override.
 * @public Builds read the relay from T3CODE_RELAY_URL (fork/ci-env.sh); no module imports it yet.
 */
export const DEFAULT_RELAY_URL = "https://relay.microcode.yangm.tech";
/**
 * Download base when the override is unset. The GitHub repo is private, so release archives are
 * mirrored to the public app origin (layout `<base>/v<version>/<file>`, like GitHub releases).
 */
export const RELEASE_DEFAULT_BASE_URL = `${PUBLIC_APP_ORIGIN}/releases`;

/**
 * The hosted web app origin (upstream: `https://app.t3.codes`). `T3CODE_HOSTED_APP_URL` /
 * `VITE_HOSTED_APP_URL` still override it.
 * @alias PUBLIC_APP_ORIGIN, typed nullable for upstream's "no hosted app" checks.
 */
export const HOSTED_APP_URL: string | null = PUBLIC_APP_ORIGIN;
/** Stand-in for callers that need some origin; `.invalid` never resolves (RFC 6761). */
export const UNSET_HOSTED_APP_URL = "https://hosted-app.invalid";
