#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date -- A one-shot release helper with no Effect runtime; runs directly under Node.
// microcode: writes the AltStore / SideStore source JSON that lists the sideloadable iPhone build.
//
//   node scripts/fork/altstore-source.ts --ipa <Microcode-X.Y.Z.ipa> --info-plist <Info.plist as JSON>
//     [--merge <previous source JSON>] [--out <file>]
//
// The IPA is served from <MICROCODE_RELEASES_URL>/ios/<ipa file name>, and the source itself from
// <MICROCODE_RELEASES_URL>/ios/altstore.json. Hosts come from the environment, else fork/deploy.env.
// --merge keeps earlier versions from a previously published source, newest first.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import { APP_ID, PRODUCT_NAME, RELEASE_REPOSITORY } from "@t3tools/shared/productIdentity";

const MAX_VERSIONS = 10;
const SOURCE_FILE_NAME = "altstore.json";
const FORK_DIR = NodeURL.fileURLToPath(new URL("../../fork/", import.meta.url));

interface SourceVersion {
  readonly version: string;
  readonly buildVersion: string;
  readonly date: string;
  readonly downloadURL: string;
  readonly size: number;
  readonly minOSVersion?: string;
}

function deploySetting(name: string): string {
  const fromEnv = process.env[name]?.trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, "");
  const deployEnv = NodeUtil.parseEnv(
    NodeFS.readFileSync(NodePath.join(FORK_DIR, "deploy.env"), "utf8"),
  );
  const value = deployEnv[name]?.trim();
  if (!value) throw new Error(`${name} is not set in the environment or fork/deploy.env.`);
  return value.replace(/\/+$/, "");
}

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(NodeFS.readFileSync(path, "utf8")) as Record<string, unknown>;
}

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

/** Earlier versions of this app from a published source, if it can be read. */
function previousVersions(path: string | undefined, bundleIdentifier: string): SourceVersion[] {
  if (path === undefined || !NodeFS.existsSync(path)) return [];
  try {
    const apps = readJson(path)["apps"];
    if (!Array.isArray(apps)) return [];
    const app = apps.find(
      (candidate: Record<string, unknown>) => candidate["bundleIdentifier"] === bundleIdentifier,
    ) as Record<string, unknown> | undefined;
    const versions = app?.["versions"];
    return Array.isArray(versions) ? (versions as SourceVersion[]) : [];
  } catch (error) {
    console.warn(`Ignoring unreadable previous source ${path}: ${String(error)}`);
    return [];
  }
}

function main(): void {
  const { values } = NodeUtil.parseArgs({
    options: {
      ipa: { type: "string" },
      "info-plist": { type: "string" },
      merge: { type: "string" },
      out: { type: "string" },
    },
  });
  if (!values.ipa || !values["info-plist"]) {
    throw new Error(
      "Usage: altstore-source.ts --ipa <file> --info-plist <json> [--merge <json>] [--out <file>]",
    );
  }

  const plist = readJson(values["info-plist"]);
  const version = stringField(plist, "CFBundleShortVersionString");
  const buildVersion = stringField(plist, "CFBundleVersion");
  if (!version || !buildVersion) {
    throw new Error("Info.plist has no CFBundleShortVersionString or CFBundleVersion.");
  }
  const bundleIdentifier = stringField(plist, "CFBundleIdentifier") ?? APP_ID;
  const minOSVersion = stringField(plist, "MinimumOSVersion");
  const privacy = Object.fromEntries(
    Object.entries(plist).filter(
      (entry): entry is [string, string] =>
        /^NS\w+UsageDescription$/.test(entry[0]) && typeof entry[1] === "string",
    ),
  );

  const releasesUrl = deploySetting("MICROCODE_RELEASES_URL");
  const appUrl = deploySetting("MICROCODE_APP_URL");
  const current: SourceVersion = {
    version,
    buildVersion,
    date: new Date().toISOString(),
    downloadURL: `${releasesUrl}/ios/${encodeURIComponent(NodePath.basename(values.ipa))}`,
    size: NodeFS.statSync(values.ipa).size,
    ...(minOSVersion ? { minOSVersion } : {}),
  };
  const versions = [
    current,
    ...previousVersions(values.merge, bundleIdentifier).filter(
      // A rebuild of the same version replaces the IPA at the same URL, so its older entries are gone.
      (entry) =>
        (entry.version !== version || entry.buildVersion !== buildVersion) &&
        entry.downloadURL !== current.downloadURL,
    ),
  ].slice(0, MAX_VERSIONS);

  const description = `${PRODUCT_NAME} for iPhone, built unsigned for sideloading. Pair it with your own ${PRODUCT_NAME} server.`;
  const source = {
    name: PRODUCT_NAME,
    identifier: `${APP_ID}.source`,
    sourceURL: `${releasesUrl}/ios/${SOURCE_FILE_NAME}`,
    website: appUrl,
    apps: [
      {
        name: PRODUCT_NAME,
        bundleIdentifier,
        developerName: RELEASE_REPOSITORY.split("/")[0],
        localizedDescription: description,
        iconURL: `${appUrl}/icon-512x512.png`,
        versions,
        appPermissions: { entitlements: [], privacy },
        // Fields older AltStore and SideStore releases read instead of `versions`.
        version: current.version,
        versionDate: current.date,
        downloadURL: current.downloadURL,
        size: current.size,
      },
    ],
    news: [],
  };

  const json = `${JSON.stringify(source, null, 2)}\n`;
  if (values.out) {
    NodeFS.writeFileSync(values.out, json);
    console.log(`Wrote ${values.out}: ${PRODUCT_NAME} ${version} (${buildVersion}).`);
  } else {
    process.stdout.write(json);
  }
}

main();
