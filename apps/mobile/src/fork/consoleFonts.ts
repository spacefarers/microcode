// microcode: Public Sans and JetBrains Mono, the Microcode theme's faces, are the mobile defaults.
// No react-native import: app.config.ts reads the file lists below at build time.

export const CONSOLE_FONT_ID = "public-sans";
export const CONSOLE_MONO_FONT_ID = "jetbrains-mono";

// Each name is a TTF's PostScript name; Android registers families under the same names.
export const CONSOLE_FONT_FAMILIES = {
  regular: "PublicSans-Regular",
  medium: "PublicSans-Medium",
  semibold: "PublicSans-SemiBold",
  bold: "PublicSans-Bold",
} as const;

// One name for every weight, like MesloLGS NF, so fontWeight picks the face.
export const CONSOLE_MONO_FONT_FAMILY = "JetBrainsMono-Regular";

// Typeface names are not translated.
export const CONSOLE_FONT_LABEL = "Public Sans";
export const CONSOLE_MONO_FONT_LABEL = "JetBrains Mono";

const fontFile = (name: string) => `./assets/fonts/${name}.ttf`;

const sans = {
  regular: fontFile(CONSOLE_FONT_FAMILIES.regular),
  medium: fontFile(CONSOLE_FONT_FAMILIES.medium),
  semibold: fontFile(CONSOLE_FONT_FAMILIES.semibold),
  bold: fontFile(CONSOLE_FONT_FAMILIES.bold),
};

const mono = {
  regular: fontFile("JetBrainsMono-Regular"),
  medium: fontFile("JetBrainsMono-Medium"),
  semibold: fontFile("JetBrainsMono-SemiBold"),
  bold: fontFile("JetBrainsMono-Bold"),
};

export const CONSOLE_IOS_FONT_FILES = [...Object.values(sans), ...Object.values(mono)];

// The 400 entries on the heavier families follow DM Sans: a relative bold step lands on the file.
export const CONSOLE_ANDROID_FONT_FAMILIES = [
  {
    fontFamily: CONSOLE_FONT_FAMILIES.regular,
    fontDefinitions: [
      { path: sans.regular, weight: 400 },
      { path: sans.medium, weight: 500 },
      { path: sans.semibold, weight: 600 },
      { path: sans.bold, weight: 700 },
    ],
  },
  {
    fontFamily: CONSOLE_FONT_FAMILIES.medium,
    fontDefinitions: [{ path: sans.medium, weight: 500 }],
  },
  {
    fontFamily: CONSOLE_FONT_FAMILIES.semibold,
    fontDefinitions: [
      { path: sans.semibold, weight: 400 },
      { path: sans.semibold, weight: 600 },
    ],
  },
  {
    fontFamily: CONSOLE_FONT_FAMILIES.bold,
    fontDefinitions: [
      { path: sans.bold, weight: 400 },
      { path: sans.bold, weight: 700 },
    ],
  },
  {
    fontFamily: CONSOLE_MONO_FONT_FAMILY,
    fontDefinitions: [
      { path: mono.regular, weight: 400 },
      { path: mono.medium, weight: 500 },
      { path: mono.semibold, weight: 600 },
      { path: mono.bold, weight: 700 },
    ],
  },
];
