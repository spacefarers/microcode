import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { PAGE_SOUND } from "@t3tools/shared/fork/botPush";
import {
  APP_ID,
  APP_ID_DEV,
  HOSTED_APP_URL,
  PRODUCT_NAME,
  URL_SCHEME,
  URL_SCHEME_DEV,
} from "@t3tools/shared/productIdentity";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { MOBILE_FORK_ENV } from "./fork.identity.ts";

// An array path, so the dots stay part of the entitlement's name.
const TIME_SENSITIVE = ["com.apple.developer.usernotifications.time-sensitive"];

// Keep config parsing independent of local env files and build credentials.
// microcode: pass through only the variant and the fork's identity keys.
vi.mock("../../scripts/lib/public-config.ts", () => ({
  // app.config.ts copies this into process.env, where undefined would become "undefined".
  loadRepoEnv: () =>
    Object.fromEntries(
      ["APP_VARIANT", ...Object.values(MOBILE_FORK_ENV)].flatMap((key) =>
        process.env[key] === undefined ? [] : [[key, process.env[key]]],
      ),
    ),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadConfig(variant: string | undefined, env: Record<string, string> = {}) {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", variant);
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return (await import("./app.config.ts")).default;
}

it.each(["prod"])("rejects APP_VARIANT=%j before selecting production IDs", async (value) => {
  await expect(loadConfig(value)).rejects.toThrow(
    "APP_VARIANT must be development, preview, or production.",
  );
});

// microcode: the fork's ids and schemes, and nothing that reaches T3's Apple team, Expo project,
// Clerk instance or hosted app; app links go to the fork's own hosted origin.
it.each([
  [undefined, APP_ID, URL_SCHEME],
  ["production", APP_ID, URL_SCHEME],
  ["development", APP_ID_DEV, URL_SCHEME_DEV],
])("uses Microcode identifiers for APP_VARIANT=%j", async (value, identifier, scheme) => {
  const config = await loadConfig(value);
  expect(config.ios?.bundleIdentifier).toBe(identifier);
  expect(config.android?.package).toBe(identifier);
  expect(config.scheme).toBe(scheme);
  expect(config.name.startsWith(PRODUCT_NAME)).toBe(true);
  expect(config.ios?.appleTeamId).toBeUndefined();
  // Thread links open the app from the fork's own hosted origin.
  const hostedHost = HOSTED_APP_URL === null ? null : new URL(HOSTED_APP_URL).host;
  expect(config.ios?.associatedDomains).toEqual(
    hostedHost === null ? undefined : [`applinks:${hostedHost}`],
  );
  expect(config.android?.intentFilters?.[0]?.data ?? []).toEqual(
    hostedHost === null ? [] : [{ scheme: "https", host: hostedHost, pathPrefix: "/threads/" }],
  );
  expect(config.owner).toBeUndefined();
  expect(config.extra?.eas?.projectId).toBeUndefined();
  expect(config.updates?.enabled).toBe(false);
  expect(config.updates?.url).toBeUndefined();
  expect(config.extra?.observability?.tracesUrl).toBeNull();
  expect(config.extra?.eas?.observe?.endpointUrl).toBe("https://observe.invalid");
  expect(JSON.stringify(config)).not.toMatch(/T3 Code|t3\.codes|t3tools|pingdotgg/u);
  // The archive cannot be signed with this before Apple grants it to the app id.
  expect(config.ios?.entitlements).not.toHaveProperty(TIME_SENSITIVE);
});

it("ships the sound that a bot's page names", async () => {
  const config = await loadConfig("production");
  const notifications = config.plugins?.find((plugin) => plugin[0] === "expo-notifications");
  const [sound] = (notifications as [string, { sounds: string[] }])[1].sounds;
  expect(NodePath.basename(sound!)).toBe(PAGE_SOUND);
  expect(NodeFS.existsSync(NodePath.join(import.meta.dirname, sound!))).toBe(true);
});

it("opts into the fork's own Apple team, EAS project, Clerk domain and hosted app from env", async () => {
  const config = await loadConfig("production", {
    [MOBILE_FORK_ENV.appleTeamId]: "ABCDE12345",
    [MOBILE_FORK_ENV.easOwner]: "microcode-owner",
    [MOBILE_FORK_ENV.easProjectId]: "00000000-0000-4000-8000-000000000000",
    [MOBILE_FORK_ENV.clerkDomain]: "clerk.example.com",
    [MOBILE_FORK_ENV.hostedAppUrl]: "https://app.example.com",
    [MOBILE_FORK_ENV.iosTimeSensitive]: "1",
  });
  expect(config.ios?.appleTeamId).toBe("ABCDE12345");
  expect(config.ios?.entitlements).toHaveProperty(TIME_SENSITIVE, true);
  expect(config.owner).toBe("microcode-owner");
  expect(config.extra?.eas?.projectId).toBe("00000000-0000-4000-8000-000000000000");
  expect(config.updates).toMatchObject({
    enabled: true,
    url: "https://u.expo.dev/00000000-0000-4000-8000-000000000000",
  });
  expect(config.ios?.associatedDomains).toEqual([
    "applinks:clerk.example.com",
    "webcredentials:clerk.example.com",
    "applinks:app.example.com",
  ]);
  expect(config.android?.intentFilters?.[0]?.data).toEqual([
    { scheme: "https", host: "app.example.com", pathPrefix: "/threads/" },
  ]);
});
