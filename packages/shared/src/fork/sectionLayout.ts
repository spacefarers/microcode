/** Where things sit on the Board's canvas, and inside a bot's section of it: the same rules for both. */

export interface Point {
  readonly x: number;
  readonly y: number;
}
export interface Size {
  readonly w: number;
  readonly h: number;
}
export type Frame = Point & Size;

/** Between two sections, and between two pieces of one. */
export const SECTION_GAP = 24;
const PIECE_GAP = 12;

const overlaps = (a: Frame, b: Frame) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const isFree = (frame: Frame, placed: readonly Frame[]) =>
  !placed.some((other) => overlaps(frame, other));

/** The free spot nearest to where `frame` was put, to its right or below, so nothing is covered. */
export function nearestFree(frame: Frame, placed: readonly Frame[], gap: number): Frame {
  if (isFree(frame, placed)) return frame;
  const from = (at: number, edges: number[]) =>
    [at, ...edges.filter((edge) => edge > at)].sort((a, b) => a - b);
  const xs = from(
    frame.x,
    placed.map((other) => other.x + other.w + gap),
  );
  const ys = from(
    frame.y,
    placed.map((other) => other.y + other.h + gap),
  );
  let best = { ...frame, y: ys.at(-1)! };
  let cost = best.y - frame.y;
  for (const y of ys) {
    for (const x of xs) {
      const moved = x - frame.x + (y - frame.y);
      if (moved >= cost) break;
      const spot = { ...frame, x, y };
      if (!isFree(spot, placed)) continue;
      best = spot;
      cost = moved;
      break;
    }
  }
  return best;
}

export interface LaidPiece {
  readonly name: string;
  /** Where its bot put it, or null to have it below what is there. */
  readonly at: Point | null;
  /** Lies under the others, as large as the section they make. */
  readonly backdrop: boolean;
}

/**
 * A bot's section: every piece where the bot put it, none covering another, and as large as they
 * need. What grows into its neighbor pushes the lower one away. It starts at its first piece; with a
 * backdrop, the space the bot left before its pieces is a margin, and is left after them too.
 */
export function layoutSection(
  pieces: readonly LaidPiece[],
  sizeOf: (name: string) => Size,
): { readonly size: Size; readonly frames: ReadonlyMap<string, Frame> } {
  const loose = pieces.filter(({ backdrop }) => !backdrop);
  // With nothing on it, a backdrop is a piece like any other.
  const items = loose.length > 0 ? loose : pieces;
  const frames = new Map<string, Frame>();
  const placed: Frame[] = [];
  const put = (name: string, frame: Frame) => {
    frames.set(name, frame);
    placed.push(frame);
  };
  const anchored = items
    .flatMap(({ name, at }) => (at === null ? [] : [{ name, at }]))
    .sort((a, b) => a.at.y - b.at.y || a.at.x - b.at.x);
  for (const { name, at } of anchored)
    put(name, nearestFree({ ...at, ...sizeOf(name) }, placed, PIECE_GAP));
  const least = (axis: "x" | "y") => Math.min(...placed.map((frame) => frame[axis]));
  const x = placed.length === 0 ? 0 : least("x");
  for (const { name, at } of items) {
    if (at !== null) continue;
    const y = placed.length === 0 ? 0 : Math.max(...placed.map((f) => f.y + f.h)) + PIECE_GAP;
    put(name, { x, y, ...sizeOf(name) });
  }
  if (placed.length === 0) return { size: { w: 0, h: 0 }, frames };
  const start = { x: least("x"), y: least("y") };
  const end = {
    x: Math.max(...placed.map((frame) => frame.x + frame.w)),
    y: Math.max(...placed.map((frame) => frame.y + frame.h)),
  };
  if (items.length === pieces.length) {
    for (const [name, frame] of frames)
      frames.set(name, { ...frame, x: frame.x - start.x, y: frame.y - start.y });
    return { size: { w: end.x - start.x, h: end.y - start.y }, frames };
  }
  const size = { w: end.x + start.x, h: end.y + start.y };
  for (const { name } of pieces) if (!frames.has(name)) frames.set(name, { x: 0, y: 0, ...size });
  return { size, frames };
}
