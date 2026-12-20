// microcode: the layout of the self-hosted release mirror (RELEASE_DEFAULT_BASE_URL). fork-release.yml
// uploads to the same paths: CLI archives and SHA256SUMS under `v<version>/`, the desktop update
// feed under `desktop/`, and root `latest*.yml` feeds that name the newest version.
import { RELEASE_DEFAULT_BASE_URL } from "../productIdentity.ts";

/** electron-updater's generic feed: `latest*.yml` and the installers they name, side by side. */
export const DESKTOP_UPDATE_FEED_URL = `${RELEASE_DEFAULT_BASE_URL}/desktop`;

/** AltStore / SideStore source for the unsigned iPhone build (fork-ios.yml publishes it). */
export const IOS_ALTSTORE_SOURCE_URL = `${RELEASE_DEFAULT_BASE_URL}/ios/altstore.json`;

/** Opens AltStore or SideStore on an iPhone and offers to add the source above. */
export const iosAddSourceLink = (app: "altstore" | "sidestore") =>
  `${app}://source?url=${encodeURIComponent(IOS_ALTSTORE_SOURCE_URL)}`;
