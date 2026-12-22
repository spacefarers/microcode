// microcode: Swift and Kotlin cannot import productIdentity and skip the build rebrand, so their
// product name and hosted thread link origin are written out. Keep them in step.
import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";

import { BOT_ACTION } from "@t3tools/shared/fork/botPush";
import { PRODUCT_NAME, PUBLIC_APP_ORIGIN } from "@t3tools/shared/productIdentity";
import { describe, expect, it } from "vite-plus/test";

const read = (path: string) =>
  NodeFS.readFileSync(
    NodeURL.fileURLToPath(new URL(`../../modules/${path}`, import.meta.url)),
    "utf8",
  );

const PHOTO_PERMISSION = `"Allow ${PRODUCT_NAME} to add photos in Settings."`;
const COMPOSER_ANDROID =
  "t3-composer-editor/android/src/main/java/expo/modules/t3composereditor/T3ComposerEditorModule.kt";
const COMPOSER_IOS = "t3-composer-editor/ios/T3ComposerEditorModule.swift";

describe("native module identity", () => {
  it("names the product in the iOS photo permission errors", () => {
    expect(read("t3-native-controls/ios/T3NativeImageViewer.swift")).toContain(PHOTO_PERMISSION);
    expect(read("t3-native-controls/ios/T3NativeControlsModule.swift")).toContain(PHOTO_PERMISSION);
  });

  it("labels Android clipboard copies with the product name", () => {
    const source = read(COMPOSER_ANDROID);
    expect(source).toContain(`ClipData.newPlainText("${PRODUCT_NAME}", text)`);
    expect(source.match(new RegExp(`^\\s*"${PRODUCT_NAME}",`, "gm"))).toHaveLength(2);
  });

  it("answers the notification buttons that the app registers", () => {
    const source = read("microcode-bot-notifications/ios/BotReplyDelegate.swift");
    for (const [name, id] of Object.entries(BOT_ACTION))
      expect(source).toContain(`static let ${name} = "${id}"`);
  });

  it("recognizes pasted thread links on the hosted app origin", () => {
    for (const path of [COMPOSER_ANDROID, COMPOSER_IOS]) {
      expect(read(path)).toContain(`"${PUBLIC_APP_ORIGIN}/threads/"`);
    }
  });
});
