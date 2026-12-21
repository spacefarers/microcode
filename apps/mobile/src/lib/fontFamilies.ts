import { Platform } from "react-native";

// microcode: the Microcode default fonts.
import {
  CONSOLE_FONT_FAMILIES,
  CONSOLE_FONT_ID,
  CONSOLE_MONO_FONT_FAMILY,
  CONSOLE_MONO_FONT_ID,
} from "../fork/consoleFonts";

export type MobileFontId = "system" | "dm-sans" | typeof CONSOLE_FONT_ID; // microcode
export type MobileMonoFontId = "system" | "meslo" | typeof CONSOLE_MONO_FONT_ID; // microcode

export interface MobileFontFamilies {
  readonly regular: string;
  readonly medium: string;
  readonly semibold: string;
  readonly bold: string;
}

const SYSTEM_FAMILY = Platform.OS === "ios" ? "System" : "sans-serif";
// Android drops weights below 700 for system families, so semibold needs Roboto's named medium face.
const SYSTEM_SEMIBOLD_FAMILY = Platform.OS === "ios" ? "System" : "sans-serif-medium";
const SYSTEM_MONO_FAMILY = Platform.OS === "ios" ? "ui-monospace" : "monospace";

// A system family has one name for every weight, so text picks its weight with fontWeight;
// MesloLGS NF does too (app.config.ts maps its weights). Keep bundled names aligned with app.config.ts.
export const MOBILE_FONT_FAMILIES: Readonly<Record<MobileFontId, MobileFontFamilies>> = {
  system: {
    regular: SYSTEM_FAMILY,
    medium: SYSTEM_FAMILY,
    semibold: SYSTEM_SEMIBOLD_FAMILY,
    bold: SYSTEM_FAMILY,
  },
  "dm-sans": {
    regular: "DMSans-Regular",
    medium: "DMSans-Medium",
    semibold: "DMSans-Bold",
    bold: "DMSans-Bold",
  },
  [CONSOLE_FONT_ID]: CONSOLE_FONT_FAMILIES, // microcode
};

export const MOBILE_MONO_FONT_FAMILIES: Readonly<Record<MobileMonoFontId, string>> = {
  system: SYSTEM_MONO_FAMILY,
  meslo: "MesloLGS-NF-Regular",
  [CONSOLE_MONO_FONT_ID]: CONSOLE_MONO_FONT_FAMILY, // microcode
};

export const DEFAULT_MOBILE_FONT_ID: MobileFontId = CONSOLE_FONT_ID; // microcode
export const DEFAULT_MOBILE_MONO_FONT_ID: MobileMonoFontId = CONSOLE_MONO_FONT_ID; // microcode

export function resolveMobileFontId(value: unknown): MobileFontId {
  if (value === CONSOLE_FONT_ID) return value; // microcode
  return value === "system" || value === "dm-sans" ? value : DEFAULT_MOBILE_FONT_ID;
}

export function resolveMobileMonoFontId(value: unknown): MobileMonoFontId {
  if (value === CONSOLE_MONO_FONT_ID) return value; // microcode
  return value === "system" || value === "meslo" ? value : DEFAULT_MOBILE_MONO_FONT_ID;
}

export function resolveFontFamilyVariables(
  fontId: MobileFontId,
  monoFontId: MobileMonoFontId,
): Record<string, string> {
  const families = MOBILE_FONT_FAMILIES[fontId];
  return {
    "--font-sans": families.regular,
    "--font-medium": families.medium,
    "--t3-font-semibold": families.semibold,
    "--font-bold": families.bold,
    "--font-mono": MOBILE_MONO_FONT_FAMILIES[monoFontId],
  };
}
