// microcode: the mobile app's fork-owned identity. Upstream hardcodes T3's Apple team, Expo
// project, Clerk domain and hosted app; Microcode reads its own from env and leaves each feature
// off when unset. Imported by app.config.ts through a relative path, like scripts/lib.
import {
  APP_ID,
  APP_ID_DEV,
  APP_ID_PREVIEW,
  HOSTED_APP_URL,
  PRODUCT_NAME,
  URL_SCHEME,
  URL_SCHEME_DEV,
  URL_SCHEME_PREVIEW,
} from "../../packages/shared/src/productIdentity.ts";
import { rewriteBrandText } from "../../scripts/fork/brand/brandText.ts";

type Env = Readonly<Record<string, string | undefined>>;

/** Expo project slug (upstream: `t3-code`). */
export const MOBILE_SLUG = PRODUCT_NAME.toLowerCase();

export const MOBILE_VARIANT_IDENTITY = {
  development: {
    appName: `${PRODUCT_NAME} Dev`,
    scheme: URL_SCHEME_DEV,
    bundleIdentifier: APP_ID_DEV,
  },
  preview: {
    appName: `${PRODUCT_NAME} Preview`,
    scheme: URL_SCHEME_PREVIEW,
    bundleIdentifier: APP_ID_PREVIEW,
  },
  production: {
    appName: PRODUCT_NAME,
    scheme: URL_SCHEME,
    bundleIdentifier: APP_ID,
  },
} as const;

/** Env keys a fork build sets to opt into signing, OTA updates, Clerk and universal links. */
export const MOBILE_FORK_ENV = {
  appleTeamId: "MICROCODE_APPLE_TEAM_ID",
  easOwner: "MICROCODE_EAS_OWNER",
  easProjectId: "MICROCODE_EAS_PROJECT_ID",
  clerkDomain: "MICROCODE_CLERK_DOMAIN",
  hostedAppUrl: "T3CODE_HOSTED_APP_URL",
  iosTimeSensitive: "MICROCODE_IOS_TIME_SENSITIVE",
} as const;

export interface MobileForkIdentity {
  readonly appleTeamId: string | undefined;
  readonly easOwner: string | undefined;
  readonly easProjectId: string | undefined;
  /** expo-updates feed; set only with the fork's own EAS project. */
  readonly updatesUrl: string | undefined;
  /** Clerk frontend API host for Sign in with Apple / passkeys associated domains. */
  readonly clerkDomain: string | undefined;
  /** Hosted web app host whose /threads/ links open the app. */
  readonly hostedAppHost: string | undefined;
  /**
   * Lets a bot's page through Focus. The app id needs Apple's Time Sensitive Notifications
   * capability and a new provisioning profile first, or the build cannot be signed.
   */
  readonly iosTimeSensitive: boolean;
}

export function resolveMobileForkIdentity(env: Env): MobileForkIdentity {
  const read = (key: string) => env[key]?.trim() || undefined;
  const easProjectId = read(MOBILE_FORK_ENV.easProjectId);
  const hostedAppUrl = read(MOBILE_FORK_ENV.hostedAppUrl) ?? HOSTED_APP_URL ?? undefined;
  return {
    appleTeamId: read(MOBILE_FORK_ENV.appleTeamId),
    easOwner: read(MOBILE_FORK_ENV.easOwner),
    easProjectId,
    updatesUrl: easProjectId ? `https://u.expo.dev/${easProjectId}` : undefined,
    clerkDomain: read(MOBILE_FORK_ENV.clerkDomain),
    hostedAppHost: hostedAppUrl ? new URL(hostedAppUrl).host : undefined,
    iosTimeSensitive: read(MOBILE_FORK_ENV.iosTimeSensitive) === "1",
  };
}

/**
 * Renames the product in user-visible native strings (permission prompts, widget descriptions)
 * without editing each upstream line, with the same rules as the bundler rebrand.
 */
export function rebrandConfigStrings<T>(value: T): T {
  if (typeof value === "string") return rewriteBrandText(value) as T;
  if (Array.isArray(value)) return value.map(rebrandConfigStrings) as T;
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, rebrandConfigStrings(entry)]),
    ) as T;
  }
  return value;
}
