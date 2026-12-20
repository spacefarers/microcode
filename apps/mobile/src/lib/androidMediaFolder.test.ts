// microcode: the Android save toast names the folder from PRODUCT_NAME, and the native module
// writes to a folder it cannot import that name for. Keep the two in step.
import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";

import { PRODUCT_NAME } from "@t3tools/shared/productIdentity";
import { describe, expect, it } from "vite-plus/test";

const NATIVE_MODULE = new URL(
  "../../modules/t3-native-controls/android/src/main/java/expo/modules/t3nativecontrols/T3NativeControlsModule.kt",
  import.meta.url,
);

describe("Android media library folder", () => {
  it("is the product name in the native module", () => {
    const source = NodeFS.readFileSync(NodeURL.fileURLToPath(NATIVE_MODULE), "utf8");
    expect(source).toContain(`Environment.DIRECTORY_PICTURES}/${PRODUCT_NAME}"`);
  });
});
