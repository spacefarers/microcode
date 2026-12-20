// microcode: the Microcode mark and wordmark, drawn from geometry so every exported size and the
// T3Wordmark components come from one definition. generate-assets.ts renders them.

/** Brand colors. */
export const PALETTE = {
  ink: "#1C1B19",
  ivory: "#F5F1E8",
  terracotta: "#D9774A",
} as const;

/**
 * The glyph: a monospace lowercase "µ" and a block cursor, filled paths in a 60 × 51 box. The
 * x-height runs from y 0 to the baseline at y 37; only the µ's left stem descends below it.
 * Every subpath winds the same way, so overlaps join under the default nonzero fill rule.
 */
export const GLYPH = {
  width: 60,
  height: 51,
  baseline: 37,
  /** The µ: stems, bowl and baseline spur. */
  mu: "M0 0H9V51H0ZM26 0H35V37H26ZM9 19.5A8.5 8.5 0 0 0 26 19.5H35A17.5 17.5 0 0 1 0 19.5ZM26 30H39V37H26Z",
  cursor: "M46 0H60V37H46Z",
} as const;

/** Pixel-fitted glyphs for tiles too small to anti-alias the vector one cleanly. */
const PIXEL_GLYPHS: Record<number, { readonly mu: string; readonly cursor: string }> = {
  16: { mu: "M3 4H5V14H3ZM7 4H9V11H7ZM5 9H7V11H5Z", cursor: "M10 4H13V11H10Z" },
  24: {
    mu: "M4 6H7V20H4ZM11 6H14V16H11ZM7 11A2 2 0 0 0 11 11H14A5 5 0 0 1 4 11Z",
    cursor: "M16 6H20V16H16Z",
  },
  32: {
    mu: "M5 8H9V27H5ZM14 8H18V21H14ZM9 14.5A2.5 2.5 0 0 0 14 14.5H18A6.5 6.5 0 0 1 5 14.5ZM14 18H20V21H14Z",
    cursor: "M22 8H27V21H22Z",
  },
};

export interface TileStyle {
  readonly background: string;
  /** Extra SVG drawn over the background, in a 100 × 100 tile. */
  readonly backgroundArt?: string;
  readonly foreground: string;
  readonly accent: string;
}

export const VARIANTS = {
  production: { background: PALETTE.ink, foreground: PALETTE.ivory, accent: PALETTE.terracotta },
  development: {
    background: "#3B2A21",
    // A faint drafting grid marks development builds.
    backgroundArt: `<g stroke="${PALETTE.ivory}" stroke-opacity="0.07" stroke-width="0.6">${[
      12.5, 25, 37.5, 50, 62.5, 75, 87.5,
    ]
      .map((v) => `<path d="M${v} 0V100M0 ${v}H100"/>`)
      .join("")}</g>`,
    foreground: PALETTE.ivory,
    accent: PALETTE.terracotta,
  },
  nightly: {
    background: "#1D1A30",
    // A few stars mark nightly builds.
    backgroundArt: `<g fill="${PALETTE.ivory}">${[
      [14, 16, 0.9, 0.5],
      [83, 12, 0.7, 0.4],
      [90, 70, 0.8, 0.35],
      [10, 82, 0.6, 0.3],
      [70, 90, 0.5, 0.3],
    ]
      .map(([x, y, r, o]) => `<circle cx="${x}" cy="${y}" r="${r}" fill-opacity="${o}"/>`)
      .join("")}</g>`,
    foreground: PALETTE.ivory,
    accent: PALETTE.terracotta,
  },
  light: { background: PALETTE.ivory, foreground: PALETTE.ink, accent: PALETTE.terracotta },
} as const satisfies Record<string, TileStyle>;

export type Variant = keyof typeof VARIANTS;

const round = (value: number) => Number(value.toFixed(4));

/** The glyph scaled so its width is `width`, centered on (cx, cy). */
export function glyphGroup(
  options: { cx: number; cy: number; width: number },
  colors: { foreground: string; accent: string },
): string {
  const k = options.width / GLYPH.width;
  const x = options.cx - options.width / 2;
  const y = options.cy - (GLYPH.height * k) / 2;
  return `<g transform="translate(${round(x)} ${round(y)}) scale(${round(k)})"><path d="${GLYPH.mu}" fill="${colors.foreground}"/><path d="${GLYPH.cursor}" fill="${colors.accent}"/></g>`;
}

export type TileShape = "rounded" | "square" | "macos";

/**
 * An app icon tile. "rounded" fills the canvas with a rounded square, "square" is full bleed
 * (iOS and Android mask it themselves), and "macos" is the classic 824 / 1024 body with a shadow.
 */
export function tileSvg(
  variant: Variant,
  size: number,
  shape: TileShape = "rounded",
  options: { readonly glyph?: boolean } = {},
): string {
  const style: TileStyle = VARIANTS[variant];
  const pixel = shape === "rounded" ? PIXEL_GLYPHS[size] : undefined;
  if (pixel) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" rx="${size * 0.22}" fill="${style.background}"/><g shape-rendering="crispEdges"><path d="${pixel.mu}" fill="${style.foreground}"/><path d="${pixel.cursor}" fill="${style.accent}"/></g></svg>`;
  }
  const inset = shape === "macos" ? 100 / 1024 : 0;
  const body = 100 * (1 - 2 * inset);
  const offset = 100 * inset;
  const radius = shape === "square" ? 0 : body * 0.225;
  const clip = `<clipPath id="body"><rect x="${offset}" y="${offset}" width="${body}" height="${body}" rx="${radius}"/></clipPath>`;
  const shadow =
    shape === "macos"
      ? `<filter id="shadow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur in="SourceAlpha" stdDeviation="1.6"/><feOffset dy="1.2"/><feComponentTransfer><feFuncA type="linear" slope="0.35"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>`
      : "";
  const art = style.backgroundArt
    ? `<g transform="translate(${offset} ${offset}) scale(${body / 100})">${style.backgroundArt}</g>`
    : "";
  const glyph =
    options.glyph === false
      ? ""
      : glyphGroup(
          { cx: 50, cy: 50 + body * 0.02, width: body * (size <= 48 ? 0.7 : 0.58) },
          style,
        );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100"><defs>${clip}${shadow}</defs><g${shadow ? ' filter="url(#shadow)"' : ""}><rect x="${offset}" y="${offset}" width="${body}" height="${body}" rx="${radius}" fill="${style.background}"/></g><g clip-path="url(#body)">${art}</g>${glyph}</svg>`;
}

/** The glyph alone on a transparent canvas of `width` × `height`. */
export function glyphSvg(options: {
  readonly width: number;
  readonly height: number;
  readonly glyphWidth: number;
  readonly foreground: string;
  readonly accent: string;
}): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${options.width}" height="${options.height}" viewBox="0 0 ${options.width} ${options.height}">${glyphGroup(
    { cx: options.width / 2, cy: options.height / 2, width: options.glyphWidth },
    options,
  )}</svg>`;
}

// Wordmark: "microcode" in a monospace cell grid, stroked centerlines.
const CELL = 60;
const STROKE = 9;
const X_TOP = 30;
const BASE = 80;
const ASCENDER = 6;
const BOWL = 15;
const yTop = X_TOP + STROKE / 2;
const yBottom = BASE - STROKE / 2;

function onBowl(cx: number, cy: number, degrees: number): string {
  const radians = (degrees * Math.PI) / 180;
  return `${round(cx + BOWL * Math.cos(radians))} ${round(cy + BOWL * Math.sin(radians))}`;
}

const LETTERS: Record<string, (c: number) => string> = {
  m: (c) => {
    const [a, b, d, r] = [c - 21, c, c + 21, 10.5];
    return `M${a} ${BASE}V${X_TOP}M${a} ${yTop + r}A${r} ${r} 0 0 1 ${b} ${yTop + r}V${BASE}M${b} ${yTop + r}A${r} ${r} 0 0 1 ${d} ${yTop + r}V${BASE}`;
  },
  i: (c) =>
    `M${c - 14} ${yTop}H${c + 1 + STROKE / 2}M${c + 1} ${X_TOP}V${BASE}M${c - 17} ${yBottom}H${c + 19}M${c + 1} ${ASCENDER}V${ASCENDER + STROKE + 1}`,
  c: (c) => {
    const [top, bottom] = [yTop + BOWL, yBottom - BOWL];
    return `M${onBowl(c, top, -40)}A${BOWL} ${BOWL} 0 0 0 ${c - BOWL} ${top}V${bottom}A${BOWL} ${BOWL} 0 0 0 ${onBowl(c, bottom, 40)}`;
  },
  o: (c) => {
    const [top, bottom] = [yTop + BOWL, yBottom - BOWL];
    return `M${c + BOWL} ${top}A${BOWL} ${BOWL} 0 0 0 ${c - BOWL} ${top}V${bottom}A${BOWL} ${BOWL} 0 0 0 ${c + BOWL} ${bottom}Z`;
  },
  r: (c) =>
    `M${c - 9} ${X_TOP}V${BASE}M${c - 9} ${yTop + 14}A14 14 0 0 1 ${c + 5} ${yTop}H${c + 17}`,
  d: (c) => {
    const [top, bottom, x] = [yTop + BOWL, yBottom - BOWL, c + BOWL];
    return `M${x} ${ASCENDER}V${BASE}M${x} ${top}A${BOWL} ${BOWL} 0 0 0 ${c - BOWL} ${top}V${bottom}A${BOWL} ${BOWL} 0 0 0 ${x} ${bottom}`;
  },
  e: (c) => {
    const [top, bottom, middle] = [yTop + BOWL, yBottom - BOWL, (X_TOP + BASE) / 2 + 1];
    return `M${c - BOWL} ${middle}H${c + BOWL}V${top}A${BOWL} ${BOWL} 0 0 0 ${c - BOWL} ${top}V${bottom}A${BOWL} ${BOWL} 0 0 0 ${onBowl(c, bottom, 40)}`;
  },
};

const WORD = "microcode";

/** "microcode" followed by the block cursor; `ink` for light backgrounds, `ivory` for dark. */
export function wordmarkSvg(options: { readonly text: string; readonly accent: string }): string {
  const d = [...WORD].map((letter, index) => LETTERS[letter]!(index * CELL + CELL / 2)).join("");
  const cursorX = WORD.length * CELL + 8;
  const width = cursorX + 22;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${BASE}" viewBox="0 0 ${width} ${BASE}"><path d="${d}" fill="none" stroke="${options.text}" stroke-width="${STROKE}"/><rect x="${cursorX}" y="${X_TOP}" width="22" height="${BASE - X_TOP}" fill="${options.accent}"/></svg>`;
}

const inner = (svg: string) => svg.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");

/** The production tile beside the wordmark, with text in `text` for the page behind it. */
export function lockupSvg(text: string): string {
  const scale = 0.8;
  const wordmark = wordmarkSvg({ text, accent: PALETTE.terracotta });
  const wordWidth = Number(/width="([\d.]+)"/.exec(wordmark)![1]);
  const width = round(128 + wordWidth * scale);
  const top = round((100 - BASE * scale) / 2 + 4);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="100" viewBox="0 0 ${width} 100">${inner(tileSvg("production", 100))}<g transform="translate(128 ${top}) scale(${scale})">${inner(wordmark)}</g></svg>`;
}
