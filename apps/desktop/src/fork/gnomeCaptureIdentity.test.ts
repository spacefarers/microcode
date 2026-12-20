// microcode: the GNOME extension is copied raw and writes these values out. Keep it in step.
// oxlint-disable effecttsgo/node-builtin-import -- Reads the raw extension sources from disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

import { resolveLinuxDesktopEntryName } from "../app/DesktopEarlyElectronStartup.ts";
import { GNOME_CAPTURE_UUID as BUNDLE_UUID } from "../snapShot/gnomeCaptureBundle.ts";
import {
  GNOME_CAPTURE_BUS_NAME,
  GNOME_CAPTURE_BUS_PATH,
  GNOME_CAPTURE_EXTENSION_NAME,
  GNOME_CAPTURE_EXTENSION_URL,
  GNOME_CAPTURE_UUID,
} from "./gnomeCaptureIdentity.ts";

const extension = NodePath.resolve(import.meta.dirname, "../../gnome-extension");
const read = (name: string) => NodeFS.readFileSync(NodePath.join(extension, name), "utf8");

it("writes the fork's uuid, name and website into the extension metadata", () => {
  const metadata = JSON.parse(read("metadata.json"));
  expect(metadata).toMatchObject({
    uuid: GNOME_CAPTURE_UUID,
    name: GNOME_CAPTURE_EXTENSION_NAME,
    url: GNOME_CAPTURE_EXTENSION_URL,
  });
  expect(BUNDLE_UUID).toBe(GNOME_CAPTURE_UUID);
});

it("exports the bus name the desktop app calls", () => {
  const source = read("extension.js");
  expect(source).toContain(`const NAME = "${GNOME_CAPTURE_BUS_NAME}";`);
  expect(source).toContain(`const PATH = "${GNOME_CAPTURE_BUS_PATH}";`);
});

it("allows the bus names packaged and dev builds request", () => {
  const list =
    /export const CLIENT_NAMES = \[([^\]]*)\]/.exec(read("captureService.js"))?.[1] ?? "";
  expect(Array.from(list.matchAll(/"([^"]+)"/g), (match) => match[1])).toEqual(
    [false, true].map(
      (isDevelopment) =>
        `${resolveLinuxDesktopEntryName(isDevelopment).replace(/\.desktop$/, "")}.SnapShot`,
    ),
  );
});
