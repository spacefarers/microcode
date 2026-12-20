// microcode: the GNOME capture extension's identity, apart from T3 Code's so both can be installed.
// The extension's JS and JSON are copied raw and cannot import productIdentity, so
// gnomeCaptureIdentity.test.ts keeps the values written out there equal to these.
import {
  PRODUCT_NAME,
  PUBLIC_APP_ORIGIN,
  RELEASE_REPOSITORY_URL,
} from "@t3tools/shared/productIdentity";

export const GNOME_CAPTURE_BUS_NAME = `org.gnome.Shell.Extensions.${PRODUCT_NAME}SnapShot`;
export const GNOME_CAPTURE_BUS_PATH = `/${GNOME_CAPTURE_BUS_NAME.replaceAll(".", "/")}`;
export const GNOME_CAPTURE_UUID = `snap-shot@${new URL(PUBLIC_APP_ORIGIN).hostname}`;
export const GNOME_CAPTURE_EXTENSION_NAME = `${PRODUCT_NAME} SnapShots`;
export const GNOME_CAPTURE_EXTENSION_URL = RELEASE_REPOSITORY_URL;
