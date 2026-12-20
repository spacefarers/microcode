// microcode: the macOS DMG window art. generate-assets.ts redraws upstream's backgrounds with the µ
// in place of T3's mark and the fork's name in the heading; build-desktop-artifact.ts stages them
// over upstream's before rendering the PNGs.
import { PRODUCT_NAME } from "../../../packages/shared/src/productIdentity.ts";
import { PALETTE, glyphGroup } from "./mark.ts";

export const DMG_CHANNELS = ["latest", "nightly"] as const;
export const UPSTREAM_DMG_BACKGROUND_DIR = "apps/desktop/resources/dmg";
export const MICROCODE_DMG_BACKGROUND_DIR = "assets/microcode/dmg";
export const dmgBackgroundFile = (channel: (typeof DMG_CHANNELS)[number]) =>
  `dmg-background-${channel}.svg`;

const UPSTREAM_MARK =
  /<!-- Official mark from [^>]*-->\s*<svg x="32" y="23" width="30" height="18" viewBox="[^"]*" fill="(#[0-9A-Fa-f]+)">[\s\S]*?<\/svg>/;
const UPSTREAM_HEADING = ">Drag T3 Code into Applications.<";
// Upstream's mark box is 18 high at (32, 23); the µ keeps that height and left edge.
const MARK_HEIGHT = 18;
const MARK_WIDTH = 21;

export function microcodeDmgBackground(upstream: string): string {
  const mark = UPSTREAM_MARK.exec(upstream);
  if (!mark || !upstream.includes(UPSTREAM_HEADING)) {
    throw new Error(
      "Upstream's DMG background changed; update scripts/fork/brand/dmgBackground.ts.",
    );
  }
  const glyph = glyphGroup(
    { cx: 32 + MARK_WIDTH / 2, cy: 23 + MARK_HEIGHT / 2, width: MARK_WIDTH },
    { foreground: mark[1]!, accent: PALETTE.terracotta },
  );
  return upstream
    .replace(UPSTREAM_MARK, `<!-- The µ from scripts/fork/brand/mark.ts. -->\n  ${glyph}`)
    .replace(UPSTREAM_HEADING, `>Drag ${PRODUCT_NAME} into Applications.<`);
}
