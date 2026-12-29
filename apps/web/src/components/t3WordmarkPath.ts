import { MICROCODE_MARK_PATH, MICROCODE_MARK_WIDTH } from "@t3tools/shared/fork/markPath"; // microcode

/** The Microcode glyphs, where upstream has "T3". Shared with canvas renderers. */
export const T3_WORDMARK_VIEWBOX = {
  x: 15.5309,
  y: 37,
  width: MICROCODE_MARK_WIDTH, // microcode
  height: 56.96,
} as const;

export const T3_WORDMARK_PATH = MICROCODE_MARK_PATH; // microcode
