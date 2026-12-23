/** Where bots' sections sit on the canvas. A section is as large as its content; only positions are saved. */

import { BOARD_PIECE_WIDTH } from "@t3tools/contracts";
import {
  type Frame,
  isFree,
  nearestFree,
  type Point,
  SECTION_GAP as GAP,
  type Size,
} from "@t3tools/shared/fork/sectionLayout";

export interface View extends Point {
  readonly zoom: number;
}

/** The grid sections without a place of their own fill: the usual width, this many to a row. */
const COLUMN = BOARD_PIECE_WIDTH;
const COLUMNS = 6;
/** A section's height until its content is measured. */
const UNMEASURED = 440;
export const ZOOM = { min: 0.1, max: 2 };
/** At this zoom and above, a section's text can be read. */
export const READABLE = 0.5;

const columnsOf = (width: number) => Math.max(1, Math.ceil((width + GAP) / (COLUMN + GAP)));
export const UNMEASURED_SIZE: Size = { w: COLUMN, h: UNMEASURED };

/** The highest free spot on the column grid at or below `top`, then the leftmost. */
function firstFree(size: Size, top: number, placed: readonly Frame[]): Frame {
  const ys = [
    top,
    ...placed.map((other) => other.y + other.h + GAP).filter((y) => y > top),
  ].toSorted((a, b) => a - b);
  for (const y of ys)
    for (let column = 0; column <= Math.max(0, COLUMNS - columnsOf(size.w)); column++) {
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
    put(key, nearestFree({ x: at.x, y: at.y, ...sizeOf(key) }, placed, GAP));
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
