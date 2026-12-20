import type { DesktopAppBranding } from "@t3tools/contracts";
// microcode: product identity lives in one shared module.
import { PRODUCT_NAME, RELEASE_DEFAULT_BASE_URL } from "@t3tools/shared/productIdentity";
import { iosAddSourceLink } from "@t3tools/shared/fork/releaseMirror";
import {
  formatAppDisplayName,
  resolveHostedAppChannelLabel,
  resolveWebAppStageLabel,
} from "./branding.logic";

function readInjectedDesktopAppBranding(): DesktopAppBranding | null {
  if (typeof window === "undefined") {
    return null;
  }

  return window.desktopBridge?.getAppBranding() ?? null;
}

const injectedDesktopAppBranding = readInjectedDesktopAppBranding();
const hostedAppChannel = import.meta.env.VITE_HOSTED_APP_CHANNEL?.trim().toLowerCase();

export const HOSTED_APP_CHANNEL =
  hostedAppChannel === "latest" || hostedAppChannel === "nightly" ? hostedAppChannel : null;
export const HOSTED_APP_CHANNEL_LABEL = resolveHostedAppChannelLabel(HOSTED_APP_CHANNEL);
export const APP_BASE_NAME = injectedDesktopAppBranding?.baseName ?? PRODUCT_NAME; // microcode
export const APP_STAGE_LABEL =
  injectedDesktopAppBranding?.stageLabel ??
  resolveWebAppStageLabel({
    hostedAppChannel: HOSTED_APP_CHANNEL,
    development: import.meta.env.DEV,
  });
export const APP_DISPLAY_NAME =
  injectedDesktopAppBranding?.displayName ??
  formatAppDisplayName({ baseName: APP_BASE_NAME, stageLabel: APP_STAGE_LABEL });
export const APP_VERSION = import.meta.env.APP_VERSION || "0.0.0";
// microcode: the fork ships from its public release mirror (the repo is private); its iPhone app
// installs through AltStore, so the phone link adds the fork's AltStore source.
export const DESKTOP_DOWNLOAD_URL = `${RELEASE_DEFAULT_BASE_URL}/`;
export const MOBILE_APP_URL = iosAddSourceLink("altstore");
