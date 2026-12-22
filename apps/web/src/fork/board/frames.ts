/** Where cards sit and how big they are. A card is as tall as its content; only positions are saved. */

import { BOARD_CARD_WIDTH } from "@t3tools/contracts";

export interface Point {
  readonly x: number;
  readonly y: number;
}
export interface Size {
  readonly w: number;
  readonly h: number;
}
export type Frame = Point & Size;
export interface View extends Point {
  readonly zoom: number;
}

export const GAP = 24;
/** One column: the width of a card unless its content needs more. */
const COLUMN = BOARD_CARD_WIDTH;
/** Columns the Board fills before it starts a new row: three wide cards side by side. */
const COLUMNS = 6;
/** The most columns one card takes, however wide its page is. */
export const CARD_COLUMNS = 4;
/** Text and visuals taller than this times their width read better wider, up to two columns. */
const TALL = 1.25;
/** Below this share of `TALL`, a widened card goes back to one column. */
const SHORT = 0.6;
/** A card's height until its content is measured. */
const UNMEASURED = 440;
export const ZOOM = { min: 0.1, max: 2 };
/** At this zoom and above, a card's text can be read. */
export const READABLE = 0.5;

export const columnsWide = (columns: number) => columns * COLUMN + (columns - 1) * GAP;
const columnsOf = (width: number) =>
  Math.min(CARD_COLUMNS, Math.max(1, Math.ceil((width + GAP) / (COLUMN + GAP))));
export const UNMEASURED_SIZE: Size = { w: COLUMN, h: UNMEASURED };

/**
 * How many columns a card's content takes: one, two when it would be a tall strip, or as many as a
 * page or table with a width of its own needs. Content that reflows can still ask for one width at
 * the other, so the card never narrows while its content is the same.
 */
export function cardColumns(current: number, content: Size, needed = 0) {
  const least = needed > 0 ? columnsOf(needed) : 1;
  const wide = Math.max(2, least);
  if (current < 2) return content.h > TALL * content.w ? wide : least;
  const asOne = (content.h * content.w) / columnsWide(1);
  return asOne < SHORT * TALL * columnsWide(1) ? least : wide;
}

const overlaps = (a: Frame, b: Frame) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const isFree = (frame: Frame, placed: readonly Frame[]) =>
  !placed.some((other) => overlaps(frame, other));

/** The free spot nearest to where `frame` was put, to its right or below, so nothing is covered. */
function nearestFree(frame: Frame, placed: readonly Frame[]): Frame {
  if (isFree(frame, placed)) return frame;
  const from = (at: number, edges: number[]) =>
    [at, ...edges.filter((edge) => edge > at)].toSorted((a, b) => a - b);
  const xs = from(
    frame.x,
    placed.map((other) => other.x + other.w + GAP),
  );
  const ys = from(
    frame.y,
    placed.map((other) => other.y + other.h + GAP),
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

/** The highest free spot on the column grid at or below `top`, then the leftmost. */
function firstFree(size: Size, top: number, placed: readonly Frame[]): Frame {
  const ys = [
    top,
    ...placed.map((other) => other.y + other.h + GAP).filter((y) => y > top),
  ].toSorted((a, b) => a - b);
  for (const y of ys)
    for (let column = 0; column <= COLUMNS - columnsOf(size.w); column++) {
      const spot = { x: column * (COLUMN + GAP), y, ...size };
      const padded = { x: spot.x, y, w: size.w, h: size.h + GAP - 1 };
      if (isFree(padded, placed)) return spot;
    }
  return { x: 0, y: ys.at(-1)!, ...size };
}

/**
 * Every card's frame, none covering another. A card with a saved position stays there; when one
 * grows into another, the one the person did not move, or else the lower one, gives way and comes
 * back when there is room again. The rest fill the grid, each group from a new row.
 */
export function placeCards(options: {
  readonly groups: readonly (readonly string[])[];
  readonly saved: Readonly<Record<string, Point>>;
  readonly sizeOf: (key: string) => Size;
  readonly moved?: readonly string[] | undefined;
  /** A card just dropped, which stays exactly where it was dropped. */
  readonly dropped?: string | undefined;
}): Map<string, Frame> {
  const { groups, saved, sizeOf } = options;
  const moved = new Set(options.moved);
  const rank = (key: string) => (key === options.dropped ? 0 : moved.has(key) ? 1 : 2);
  const frames = new Map<string, Frame>();
  const placed: Frame[] = [];
  const put = (key: string, frame: Frame) => {
    frames.set(key, frame);
    placed.push(frame);
  };
  const anchored = groups
    .flat()
    .flatMap((key) => (saved[key] ? [{ key, at: saved[key] }] : []))
    .toSorted((a, b) => rank(a.key) - rank(b.key) || a.at.y - b.at.y || a.at.x - b.at.x);
  for (const { key, at } of anchored)
    put(key, nearestFree({ x: at.x, y: at.y, ...sizeOf(key) }, placed));
  let top = 0;
  for (const group of groups) {
    let bottom = top;
    for (const key of group) {
      if (frames.has(key)) continue;
      const frame = firstFree(sizeOf(key), top, placed);
      put(key, frame);
      bottom = Math.max(bottom, frame.y + frame.h + GAP);
    }
    top = bottom;
  }
  return frames;
}

/**
 * The view that shows these frames, no larger than actual size. When they would have to shrink
 * below `least`, it shows their top at that zoom instead.
 */
export function fitView(
  fit: readonly Frame[],
  box: { readonly width: number; readonly height: number },
  least = ZOOM.min,
): View | null {
  if (fit.length === 0) return null;
  const left = Math.min(...fit.map((frame) => frame.x));
  const top = Math.min(...fit.map((frame) => frame.y));
  const width = Math.max(...fit.map((frame) => frame.x + frame.w)) - left + 2 * GAP;
  const height = Math.max(...fit.map((frame) => frame.y + frame.h)) - top + 2 * GAP;
  const zoom = Math.max(least, Math.min(1, box.width / width, box.height / height));
  const center = (space: number, size: number) => Math.max(0, (space - size * zoom) / 2);
  return {
    zoom,
    x: center(box.width, width) - (left - GAP) * zoom,
    y: center(box.height, height) - (top - GAP) * zoom,
  };
}
