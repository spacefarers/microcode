// oxlint-disable effecttsgo/node-builtin-import -- reads fork/deploy.env, which the release workflows upload by
import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import {
  CLI_RELEASE_CHECKSUMS_FILE,
  cliArchiveFileName,
  cliReleaseAssetUrl,
  cliReleaseDownloadBaseUrl,
} from "../cliRelease.ts";
import { RELEASE_DEFAULT_BASE_URL } from "../productIdentity.ts";
import { DESKTOP_UPDATE_FEED_URL } from "./releaseMirror.ts";

const deploySettings = new Map(
  NodeFS.readFileSync(new URL("../../../../fork/deploy.env", import.meta.url), "utf8")
    .split("\n")
    .flatMap((line) => {
      const match = /^([A-Z_]+)=(.*)$/.exec(line);
      return match?.[1] === undefined || match[2] === undefined
        ? []
        : [[match[1], match[2]] as const];
    }),
);

// fork-release.yml copies `<cli dir>` to MICROCODE_DEPLOY_RELEASES_DIR/v<version>, which Caddy
// serves at MICROCODE_RELEASES_URL/v<version>; installers must download from exactly there.
describe("release mirror layout", () => {
  it("downloads from the URL the release workflow publishes to", () => {
    expect(RELEASE_DEFAULT_BASE_URL).toBe(deploySettings.get("MICROCODE_RELEASES_URL"));
    expect(DESKTOP_UPDATE_FEED_URL).toBe(`${deploySettings.get("MICROCODE_RELEASES_URL")}/desktop`);
  });

  it("puts each version's archives and checksums under v<version>/", () => {
    const version = "0.1.17-microcode.1";
    const archive = cliArchiveFileName(version, "linux-x64");
    expect(archive).toBe("t3-0.1.17-microcode.1-linux-x64.tar.gz");
    expect(cliReleaseAssetUrl(version, archive)).toBe(
      `${RELEASE_DEFAULT_BASE_URL}/v${version}/${archive}`,
    );
    expect(cliReleaseAssetUrl(version, CLI_RELEASE_CHECKSUMS_FILE)).toBe(
      `${RELEASE_DEFAULT_BASE_URL}/v${version}/SHA256SUMS`,
    );
    expect(cliReleaseDownloadBaseUrl(version)).toBe(`${RELEASE_DEFAULT_BASE_URL}/v${version}`);
    // A T3CODE_RELEASE_BASE_URL override keeps the same layout.
    expect(cliReleaseAssetUrl(version, archive, "https://mirror.example/r/")).toBe(
      `https://mirror.example/r/v${version}/${archive}`,
    );
  });
});
