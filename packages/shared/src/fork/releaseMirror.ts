// microcode: the layout of the self-hosted release mirror (RELEASE_DEFAULT_BASE_URL). fork-release.yml
// uploads to the same paths: CLI archives and SHA256SUMS under `v<version>/`, the desktop update
// feed under `desktop/`, and root `latest*.yml` feeds that name the newest version.
import { RELEASE_DEFAULT_BASE_URL } from "../productIdentity.ts";

/** electron-updater's generic feed: `latest*.yml` and the installers they name, side by side. */
export const DESKTOP_UPDATE_FEED_URL = `${RELEASE_DEFAULT_BASE_URL}/desktop`;

/** Names the newest release for every platform; GitHub's release pages need a login. */
export const NEWEST_RELEASE_FEED_URL = `${RELEASE_DEFAULT_BASE_URL}/latest-linux.yml`;

/** The feed's release as a GitHub release entry, or none when the feed is unreadable. */
export function releasesFromMirrorFeed(feed: string): ReadonlyArray<{ readonly tag_name: string }> {
  const version = /^version: ['"]?([^'"\s]+)/m.exec(feed)?.[1];
  return version === undefined ? [] : [{ tag_name: `v${version}` }];
}
