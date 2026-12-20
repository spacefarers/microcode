#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date, effecttsgo/global-fetch -- A one-shot release helper with no Effect runtime; runs directly under Node.
// microcode: App Store Connect API helper for fork-ios.yml's TestFlight job.
//
//   node scripts/fork/app-store-connect.ts install-profiles --bundle-ids <id,id,...> --out <file>
//
// Installs the newest active App Store provisioning profile of each bundle id where Xcode looks
// for profiles, and writes {"<bundle id>": "<profile name>"} to --out for manual signing and
// ExportOptions.plist. Reads the API key from APPLE_API_KEY (.p8 text or a path to it),
// APPLE_API_KEY_ID and APPLE_API_ISSUER.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

const API_ORIGIN = "https://api.appstoreconnect.apple.com";
const PROFILE_TYPE = "IOS_APP_STORE";
// Apple rejects tokens that live longer than 20 minutes.
const TOKEN_LIFETIME_SECONDS = 15 * 60;
const PROFILE_DIRS = [
  NodePath.join(NodeOS.homedir(), "Library/MobileDevice/Provisioning Profiles"),
  NodePath.join(NodeOS.homedir(), "Library/Developer/Xcode/UserData/Provisioning Profiles"),
];
const USAGE =
  "Usage: app-store-connect.ts install-profiles --bundle-ids <id,id,...> --out <profiles.json>";

interface Resource<Attributes> {
  readonly id: string;
  readonly attributes: Attributes;
}

interface Page<Attributes> {
  readonly data: ReadonlyArray<Resource<Attributes>>;
  readonly links?: { readonly next?: string };
}

interface BundleIdAttributes {
  readonly identifier: string;
}

interface ProfileAttributes {
  readonly name: string;
  readonly profileType: string;
  readonly profileState: string;
  readonly profileContent: string;
  readonly createdDate?: string;
  readonly expirationDate?: string;
}

interface InstalledProfile {
  readonly name: string;
  readonly uuid: string;
  readonly expirationDate: string | undefined;
}

function requireEnv(names: ReadonlyArray<string>): Record<string, string> {
  const missing = names.filter((name) => !process.env[name]?.trim());
  if (missing.length > 0) throw new Error(`Set ${missing.join(", ")} in the environment.`);
  return Object.fromEntries(names.map((name) => [name, process.env[name]!.trim()]));
}

function base64Url(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url");
}

function createToken(): string {
  const env = requireEnv(["APPLE_API_KEY", "APPLE_API_KEY_ID", "APPLE_API_ISSUER"]);
  const keyText = env["APPLE_API_KEY"]!.includes("-----BEGIN")
    ? env["APPLE_API_KEY"]!
    : NodeFS.readFileSync(env["APPLE_API_KEY"]!, "utf8");
  const issuedAt = Math.floor(Date.now() / 1000);
  const header = { alg: "ES256", kid: env["APPLE_API_KEY_ID"], typ: "JWT" };
  const payload = {
    iss: env["APPLE_API_ISSUER"],
    iat: issuedAt,
    exp: issuedAt + TOKEN_LIFETIME_SECONDS,
    aud: "appstoreconnect-v1",
  };
  const signingInput = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(payload))}`;
  const signature = NodeCrypto.sign("sha256", Buffer.from(signingInput), {
    key: NodeCrypto.createPrivateKey(keyText),
    dsaEncoding: "ieee-p1363",
  });
  return `${signingInput}.${base64Url(signature)}`;
}

async function getAll<Attributes>(token: string, path: string): Promise<Resource<Attributes>[]> {
  const resources: Resource<Attributes>[] = [];
  let url: string | undefined = `${API_ORIGIN}${path}`;
  while (url) {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const body: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const errors = (body as { errors?: ReadonlyArray<{ title?: string; detail?: string }> })
        ?.errors;
      const reason = errors?.map((error) => error.detail ?? error.title).join("; ");
      throw new Error(`App Store Connect ${response.status} for ${path}: ${reason ?? "no detail"}`);
    }
    const page = body as Page<Attributes>;
    resources.push(...page.data);
    url = page.links?.next;
  }
  return resources;
}

/** The newest active App Store profile of a bundle id. */
async function findProfile(
  token: string,
  bundleId: string,
): Promise<Resource<ProfileAttributes> | undefined> {
  const bundleIds = await getAll<BundleIdAttributes>(
    token,
    `/v1/bundleIds?filter[identifier]=${encodeURIComponent(bundleId)}&limit=200`,
  );
  // The identifier filter also matches longer ids that contain it.
  const registered = bundleIds.find((candidate) => candidate.attributes.identifier === bundleId);
  if (!registered) throw new Error(`${bundleId} is not registered in the developer portal.`);
  const profiles = await getAll<ProfileAttributes>(
    token,
    `/v1/bundleIds/${registered.id}/profiles?limit=200`,
  );
  return profiles
    .filter(
      (profile) =>
        profile.attributes.profileType === PROFILE_TYPE &&
        profile.attributes.profileState === "ACTIVE",
    )
    .toSorted((a, b) =>
      (b.attributes.createdDate ?? b.attributes.expirationDate ?? "").localeCompare(
        a.attributes.createdDate ?? a.attributes.expirationDate ?? "",
      ),
    )[0];
}

/** Writes a profile where Xcode and xcodebuild look for it, named by the UUID it embeds. */
function installProfile(profile: Resource<ProfileAttributes>): InstalledProfile {
  const content = Buffer.from(profile.attributes.profileContent, "base64");
  // The CMS envelope stores the profile's XML plist uncompressed.
  const uuid = /<key>UUID<\/key>\s*<string>([0-9A-Fa-f-]{36})<\/string>/.exec(
    content.toString("latin1"),
  )?.[1];
  if (!uuid) throw new Error(`Profile "${profile.attributes.name}" has no UUID.`);
  for (const dir of PROFILE_DIRS) {
    NodeFS.mkdirSync(dir, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(dir, `${uuid}.mobileprovision`), content);
  }
  return {
    name: profile.attributes.name,
    uuid,
    expirationDate: profile.attributes.expirationDate,
  };
}

async function installProfiles(bundleIds: ReadonlyArray<string>, out: string): Promise<void> {
  const token = createToken();
  const names: Record<string, string> = {};
  const missing: string[] = [];
  for (const bundleId of bundleIds) {
    const profile = await findProfile(token, bundleId);
    if (!profile) {
      missing.push(bundleId);
      continue;
    }
    const installed = installProfile(profile);
    names[bundleId] = installed.name;
    console.log(
      `${bundleId}: "${installed.name}" (${installed.uuid}, expires ${installed.expirationDate ?? "unknown"})`,
    );
  }
  if (missing.length > 0) {
    throw new Error(
      `No active ${PROFILE_TYPE} profile for ${missing.join(", ")}. Create one in the developer portal.`,
    );
  }
  NodeFS.writeFileSync(out, `${JSON.stringify(names, null, 2)}\n`);
  console.log(`Wrote ${out}.`);
}

async function main(): Promise<void> {
  const { values, positionals } = NodeUtil.parseArgs({
    allowPositionals: true,
    options: {
      "bundle-ids": { type: "string" },
      out: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return;
  }
  const bundleIds = (values["bundle-ids"] ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id !== "");
  if (positionals[0] !== "install-profiles" || bundleIds.length === 0 || !values.out) {
    throw new Error(USAGE);
  }
  await installProfiles(bundleIds, values.out);
}

await main();
