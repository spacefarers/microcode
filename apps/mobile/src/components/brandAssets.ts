import Constants from "expo-constants";

const appVariant = Constants.expoConfig?.extra?.appVariant;

// microcode: Microcode's icons (BRAND_ASSET_PATHS.*WebAppleTouchIconPng; Metro needs literal requires).
export const T3_CODE_BRAND_MARK_SOURCE =
  appVariant === "development"
    ? require("../../../../assets/microcode/dev/web-apple-touch-180.png")
    : appVariant === "preview"
      ? require("../../../../assets/microcode/nightly/web-apple-touch-180.png")
      : require("../../../../assets/microcode/prod/web-apple-touch-180.png");
