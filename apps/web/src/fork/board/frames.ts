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
  /** Cards that came after the others had their places, oldest first. They give way to all before them. */
  readonly late?: readonly string[] | undefined;
  /** Late cards by the comment they are below; those of one comment stay side by side. */
  readonly below?: Readonly<Record<string, string>> | undefined;
  /** A card just dropped, which stays exactly where it was dropped. */
  readonly dropped?: string | undefined;
}): Map<string, Frame> {
  const { groups, saved, sizeOf } = options;
  const moved = new Set(options.moved);
  const { late = [], below = {} } = options;
  const rank = (key: string) => {
    if (key === options.dropped) return 0;
    if (moved.has(key)) return 1;
    return late.includes(key) ? 3 + late.indexOf(key) : 2;
  };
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
  const rows = new Map<string, Frame>();
  for (const { key, at } of anchored) {
    const comment = below[key];
    const before = comment === undefined ? undefined : rows.get(comment);
    const x = before ? Math.max(at.x, before.x + before.w + GAP) : at.x;
    put(key, nearestFree({ x, y: at.y, ...sizeOf(key) }, placed, GAP));
    if (comment !== undefined) rows.set(comment, frames.get(key)!);
  }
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

/** The comment a new card came from. */
export interface Cause {
  readonly id: string;
  /** Its place, as large as it is now. */
  readonly frame: Frame;
}

/**
 * Where new cards go, in turn: below the comment that led to them, those of one comment side by
 * side, or else where the person is looking, and never over anything that is there. Nothing else
 * moves for them.
 */
export function placeNewCards(options: {
  readonly cards: ReadonlyArray<{
    readonly key: string;
    readonly size: Size;
    readonly comment: Cause | null;
  }>;
  /** The cards already below a comment, by its id. */
  readonly rows: ReadonlyMap<string, readonly Frame[]>;
  readonly placed: readonly Frame[];
  /** The part of the canvas on screen. */
  readonly seen: Frame;
}): Map<string, Point> {
  const { seen } = options;
  const placed = [...options.placed];
  const places = new Map<string, Point>();
  const rows = new Map(options.rows);
  for (const { key, size, comment } of options.cards) {
    const row = comment ? (rows.get(comment.id) ?? []) : [];
    const last = row.toSorted((a, b) => a.x - b.x).at(-1);
    const frame = comment
      ? nearestFree(
          {
            x: last ? last.x + last.w + GAP : comment.frame.x,
            y: last?.y ?? comment.frame.y + comment.frame.h + GAP,
            ...size,
          },
          placed,
          GAP,
        )
      : (freeIn(seen, size, placed) ??
        nearestFree({ x: seen.x + GAP, y: seen.y + GAP, ...size }, placed, GAP));
    placed.push(frame);
    if (comment) rows.set(comment.id, [...row, frame]);
    places.set(key, { x: frame.x, y: frame.y });
  }
  return places;
}

/** The first spot of `size` in `area` that is free with room around it, or null when it is full. */
function freeIn(area: Frame, size: Size, placed: readonly Frame[]): Frame | null {
  const within = (start: number, length: number, room: number, ends: readonly number[]) =>
    [start, ...ends]
      .map((end) => end + GAP)
      .filter((at) => at > start && at + room + GAP <= start + length)
      .toSorted((a, b) => a - b);
  const xs = within(
    area.x,
    area.w,
    size.w,
    placed.map(({ x, w }) => x + w),
  );
  const ys = within(
    area.y,
    area.h,
    size.h,
    placed.map(({ y, h }) => y + h),
  );
  for (const y of ys)
    for (const x of xs) {
      const around = {
        x: x - GAP + 1,
        y: y - GAP + 1,
        w: size.w + 2 * GAP - 2,
        h: size.h + 2 * GAP - 2,
      };
      if (isFree(around, placed)) return { x, y, ...size };
    }
  return null;
}
