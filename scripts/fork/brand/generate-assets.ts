// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- One-shot asset generator; plain Node is enough.
// microcode: renders every Microcode icon, splash and logo from mark.ts. Upstream's
// `vp run icons:export` needs macOS Icon Composer and draws T3's mark; this replaces it for the
// fork. Run `node scripts/fork/brand/generate-assets.ts` after changing mark.ts; pass `--dmg` to
// redraw only the macOS DMG backgrounds (after upstream changes its own).
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import sharp from "sharp";

import { BRAND_ASSET_PATHS, DEVELOPMENT_PUBLIC_ICON_OVERRIDES } from "../../lib/brand-assets.ts";
import { REPO_ROOT } from "./brandText.ts";
import {
  DMG_CHANNELS,
  MICROCODE_DMG_BACKGROUND_DIR,
  UPSTREAM_DMG_BACKGROUND_DIR,
  dmgBackgroundFile,
  microcodeDmgBackground,
} from "./dmgBackground.ts";
import {
  GLYPH,
  PALETTE,
  VARIANTS,
  glyphSvg,
  lockupSvg,
  tileSvg,
  wordmarkSvg,
  type TileShape,
  type Variant,
} from "./mark.ts";

const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const ANDROID_CANVAS = 432;
// The mobile splash is frame 0 of WelcomeIntro (packages/client-runtime/src/welcomeMotion.ts):
// a 640 × 380 scene drawn at 3×, whose horizon starts 32 points low at 28% opacity and whose
// 140 × 108 mark sits centered at (320, 168).
const SPLASH = { scale: 3, horizonLift: 32, horizonOpacity: 0.28, mark: { x: 250, y: 114 } };
const WELCOME_MARK = { width: 420, height: 324 };

const out = (relative: string) => NodePath.join(REPO_ROOT, relative);

function write(relative: string, data: string | Buffer) {
  NodeFS.mkdirSync(NodePath.dirname(out(relative)), { recursive: true });
  NodeFS.writeFileSync(out(relative), data);
}

const png = (svg: string) => sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();

async function flatPng(svg: string, background: string) {
  return sharp(Buffer.from(svg)).flatten({ background }).png({ compressionLevel: 9 }).toBuffer();
}

/** A PNG-compressed .ico, which every Windows and browser version this app supports reads. */
function ico(images: ReadonlyArray<{ size: number; data: Buffer }>): Buffer {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, index) => {
    const entry = 6 + 16 * index;
    header.writeUInt8(size >= 256 ? 0 : size, entry);
    header.writeUInt8(size >= 256 ? 0 : size, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(data.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.data)]);
}

async function tileIco(variant: Variant) {
  const images = [];
  for (const size of ICO_SIZES) images.push({ size, data: await png(tileSvg(variant, size)) });
  return ico(images);
}

const tile = (variant: Variant, size: number, shape?: TileShape) =>
  png(tileSvg(variant, size, shape));

/** Converts an sRGB hex color to Icon Composer's display-p3 fill notation. */
function displayP3(hex: string): string {
  const linear = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const [r, g, b] = linear as [number, number, number];
  const p3 = [
    0.8225 * r + 0.1774 * g,
    0.0332 * r + 0.9669 * g,
    0.0171 * r + 0.0724 * g + 0.9108 * b,
  ].map((c) => {
    const v = Math.min(1, Math.max(0, c));
    return (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055).toFixed(5);
  });
  return `display-p3:${p3.join(",")},1.00000`;
}

/** Icon Composer project: the background fill and one layer each for the µ and the cursor. */
function iconComposerProject(variant: Variant, directory: string) {
  const style = VARIANTS[variant];
  // Layers are centered 128 × 128 canvases scaled by 8, like upstream's projects.
  const layer = (path: string, fill: string) =>
    `<svg width="128" height="128" viewBox="0 0 128 128" fill="none" xmlns="http://www.w3.org/2000/svg"><g transform="translate(${64 - 37} ${64 - (GLYPH.height * 74) / GLYPH.width / 2 + 2}) scale(${74 / GLYPH.width})"><path d="${path}" fill="${fill}"/></g></svg>\n`;
  write(`${directory}/Assets/mu.svg`, layer(GLYPH.mu, style.foreground));
  write(`${directory}/Assets/cursor.svg`, layer(GLYPH.cursor, style.accent));
  const position = { scale: 8, "translation-in-points": [0, 0] };
  const icon = {
    fill: { solid: displayP3(style.background) },
    groups: [
      {
        layers: [
          { "image-name": "cursor.svg", name: "Cursor", position },
          { "image-name": "mu.svg", name: "Mu", position },
        ],
        shadow: { kind: "neutral", opacity: 0.5 },
        translucency: { enabled: true, value: 0.5 },
      },
    ],
    "supported-platforms": { circles: ["watchOS"], squares: "shared" },
  };
  write(`${directory}/icon.json`, `${JSON.stringify(icon, null, 2)}\n`);
}

const VARIANT_KEYS = {
  production: {
    iconComposerProject: BRAND_ASSET_PATHS.productionIconComposerProject,
    ios: BRAND_ASSET_PATHS.productionIosIconPng,
    macos: BRAND_ASSET_PATHS.productionMacIconPng,
    universal: BRAND_ASSET_PATHS.productionLinuxIconPng,
    windowsIco: BRAND_ASSET_PATHS.productionWindowsIconIco,
    faviconIco: BRAND_ASSET_PATHS.productionWebFaviconIco,
    favicon16: BRAND_ASSET_PATHS.productionWebFavicon16Png,
    favicon32: BRAND_ASSET_PATHS.productionWebFavicon32Png,
    appleTouch: BRAND_ASSET_PATHS.productionWebAppleTouchIconPng,
    icon192: BRAND_ASSET_PATHS.productionWebIcon192Png,
    icon512: BRAND_ASSET_PATHS.productionWebIcon512Png,
  },
  nightly: {
    iconComposerProject: BRAND_ASSET_PATHS.nightlyIconComposerProject,
    ios: BRAND_ASSET_PATHS.nightlyIosIconPng,
    macos: BRAND_ASSET_PATHS.nightlyMacIconPng,
    universal: BRAND_ASSET_PATHS.nightlyLinuxIconPng,
    windowsIco: BRAND_ASSET_PATHS.nightlyWindowsIconIco,
    faviconIco: BRAND_ASSET_PATHS.nightlyWebFaviconIco,
    favicon16: BRAND_ASSET_PATHS.nightlyWebFavicon16Png,
    favicon32: BRAND_ASSET_PATHS.nightlyWebFavicon32Png,
    appleTouch: BRAND_ASSET_PATHS.nightlyWebAppleTouchIconPng,
    icon192: BRAND_ASSET_PATHS.nightlyWebIcon192Png,
    icon512: BRAND_ASSET_PATHS.nightlyWebIcon512Png,
  },
  development: {
    iconComposerProject: BRAND_ASSET_PATHS.developmentIconComposerProject,
    ios: BRAND_ASSET_PATHS.developmentIosIconPng,
    macos: BRAND_ASSET_PATHS.developmentDesktopIconPng,
    universal: BRAND_ASSET_PATHS.developmentUniversalIconPng,
    windowsIco: BRAND_ASSET_PATHS.developmentWindowsIconIco,
    faviconIco: BRAND_ASSET_PATHS.developmentWebFaviconIco,
    favicon16: BRAND_ASSET_PATHS.developmentWebFavicon16Png,
    favicon32: BRAND_ASSET_PATHS.developmentWebFavicon32Png,
    appleTouch: BRAND_ASSET_PATHS.developmentWebAppleTouchIconPng,
    icon192: BRAND_ASSET_PATHS.developmentWebIcon192Png,
    icon512: BRAND_ASSET_PATHS.developmentWebIcon512Png,
  },
} as const;

async function variantIcons(variant: keyof typeof VARIANT_KEYS) {
  const paths = VARIANT_KEYS[variant];
  const background = VARIANTS[variant].background;
  // iOS and the apple-touch icon must be opaque; the system rounds them.
  write(paths.ios, await flatPng(tileSvg(variant, 1024, "square"), background));
  write(paths.macos, await tile(variant, 1024, "macos"));
  write(paths.universal, await tile(variant, 1024));
  const windowsIco = await tileIco(variant);
  write(paths.windowsIco, windowsIco);
  write(paths.faviconIco, windowsIco);
  write(paths.favicon16, await tile(variant, 16));
  write(paths.favicon32, await tile(variant, 32));
  write(paths.appleTouch, await flatPng(tileSvg(variant, 180, "square"), background));
  write(paths.icon192, await tile(variant, 192));
  write(paths.icon512, await tile(variant, 512));
  iconComposerProject(variant, paths.iconComposerProject);
}

async function logos() {
  write("assets/microcode/mark.svg", `${tileSvg("production", 512)}\n`);
  write("assets/microcode/mark-light.svg", `${tileSvg("light", 512)}\n`);
  write(
    "assets/microcode/glyph.svg",
    `${glyphSvg({ width: GLYPH.width, height: GLYPH.height, glyphWidth: GLYPH.width, foreground: PALETTE.ink, accent: PALETTE.terracotta })}\n`,
  );
  write(
    "assets/microcode/wordmark-on-light.svg",
    `${wordmarkSvg({ text: PALETTE.ink, accent: PALETTE.terracotta })}\n`,
  );
  write(
    "assets/microcode/wordmark-on-dark.svg",
    `${wordmarkSvg({ text: PALETTE.ivory, accent: PALETTE.terracotta })}\n`,
  );
  write("assets/microcode/lockup-on-light.svg", `${lockupSvg(PALETTE.ink)}\n`);
  write("assets/microcode/lockup-on-dark.svg", `${lockupSvg(PALETTE.ivory)}\n`);
}

async function webPublic() {
  for (const override of DEVELOPMENT_PUBLIC_ICON_OVERRIDES) {
    NodeFS.copyFileSync(out(override.sourceRelativePath), out(override.targetRelativePath));
  }
}

async function mobile() {
  const glyphOnly = (size: number, glyphWidth: number, foreground: string, accent: string) =>
    png(glyphSvg({ width: size, height: size, glyphWidth, foreground, accent }));
  // The adaptive foreground stays inside Android's 66 / 108 safe circle; the monochrome
  // (themed) icon uses the same artwork's alpha.
  const foreground = await glyphOnly(
    ANDROID_CANVAS,
    ANDROID_CANVAS * 0.44,
    PALETTE.ivory,
    PALETTE.terracotta,
  );
  write("apps/mobile/assets/android-icon-foreground.png", foreground);
  write("apps/mobile/assets/android-icon-mark.png", foreground);
  for (const variant of ["development", "nightly"] as const) {
    const suffix = variant === "development" ? "dev" : "nightly";
    const background = tileSvg(variant, ANDROID_CANVAS, "square", { glyph: false });
    write(`apps/mobile/assets/android-icon-background-${suffix}.png`, await png(background));
  }
  write(
    "apps/mobile/assets/android-notification-icon.png",
    await glyphOnly(96, 76, "#FFFFFF", "#FFFFFF"),
  );
  write(
    "apps/mobile/assets/widget/T3Mark.svg",
    `${glyphSvg({ width: GLYPH.width, height: GLYPH.height, glyphWidth: GLYPH.width, foreground: "#000000", accent: "#000000" })}\n`,
  );

  for (const theme of ["dark", "light"] as const) {
    const folder = theme === "dark" ? "" : "light/";
    const foregroundColor = theme === "dark" ? PALETTE.ivory : PALETTE.ink;
    const mark = await png(
      glyphSvg({
        ...WELCOME_MARK,
        glyphWidth: 270,
        foreground: foregroundColor,
        accent: PALETTE.terracotta,
      }),
    );
    write(`apps/mobile/assets/welcome-motion/${folder}mark.png`, mark);

    // Repaint the splash's mark slot from the horizon art, then draw the new mark over it.
    const splashPath = `apps/mobile/assets/splash/welcome-${theme}.png`;
    const canvas = { width: 640 * SPLASH.scale, height: 380 * SPLASH.scale };
    const horizon = await sharp(out(`apps/mobile/assets/welcome-motion/${folder}horizon.jpg`))
      .ensureAlpha(SPLASH.horizonOpacity)
      .png()
      .toBuffer();
    const sky = await sharp({
      create: { ...canvas, channels: 4, background: theme === "dark" ? "#000000" : "#FFFFFF" },
    })
      .composite([{ input: horizon, top: SPLASH.horizonLift * SPLASH.scale, left: 0 }])
      .png()
      .toBuffer();
    const slot = {
      left: SPLASH.mark.x * SPLASH.scale,
      top: SPLASH.mark.y * SPLASH.scale,
      ...WELCOME_MARK,
    };
    const patch = await sharp(sky).extract(slot).png().toBuffer();
    const splash = await sharp(out(splashPath))
      .composite([
        { input: patch, left: slot.left, top: slot.top },
        { input: mark, left: slot.left, top: slot.top },
      ])
      .removeAlpha()
      .png({ compressionLevel: 9 })
      .toBuffer();
    write(splashPath, splash);
  }
}

function dmgBackgrounds() {
  for (const channel of DMG_CHANNELS) {
    const file = dmgBackgroundFile(channel);
    const upstream = NodeFS.readFileSync(out(`${UPSTREAM_DMG_BACKGROUND_DIR}/${file}`), "utf8");
    write(`${MICROCODE_DMG_BACKGROUND_DIR}/${file}`, microcodeDmgBackground(upstream));
  }
}

if (!process.argv.includes("--dmg")) {
  for (const variant of Object.keys(VARIANT_KEYS) as Array<keyof typeof VARIANT_KEYS>) {
    await variantIcons(variant);
  }
  await logos();
  await webPublic();
  await mobile();
}
dmgBackgrounds();
console.log("Generated Microcode brand assets.");
