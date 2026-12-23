import type { ElementBox } from "@t3tools/shared/fork/boardFrame";
import * as Schema from "effect/Schema";

/**
 * Where a comment sits in a section: on one of its pieces, and there on the element the piece's code
 * named with an `id` or a React key, at a share of that element's size. The comment then stays on it when the bot
 * rearranges the section or the piece.
 */
export const Anchor = Schema.Struct({
  part: Schema.String,
  /** The name of the element. */
  element: Schema.optional(Schema.String),
  /** Shares of the element, or of the piece. */
  x: Schema.Number,
  y: Schema.Number,
  /** Shares of the piece, for when the element is gone. */
  fallback: Schema.optional(Schema.Struct({ x: Schema.Number, y: Schema.Number })),
});
export type Anchor = typeof Anchor.Type;

const PART_ATTR = "data-board-part";
/** Marks an element as a part comments can sit on. The name must stay the same between renders. */
export const partProps = (name: string) => ({ [PART_ATTR]: name });

/** Names a piece of a section, so a comment on it can say which. */
const PIECE = "piece:";
export const pieceProps = (name: string) => partProps(PIECE + name);

/** What each page said last: the named element under the pointer, and where those asked for are. */
const pages = new WeakMap<
  Element,
  {
    on?: { readonly name: string; readonly box: ElementBox } | null;
    boxes?: ReadonlyMap<string, ElementBox>;
  }
>();
export const pageSaid = (frame: Element, said: NonNullable<ReturnType<typeof pages.get>>) =>
  void pages.set(frame, { ...pages.get(frame), ...said });

/** The window's pixels for a box in a page, kept inside its frame whatever the page says. */
function boxInWindow(frame: HTMLElement, { x, y, w, h }: ElementBox) {
  const outer = frame.getBoundingClientRect();
  const scale = outer.width / frame.offsetWidth || 1;
  const within = (at: number, size: number) => Math.min(size, Math.max(0, at)) * scale;
  const left = outer.left + within(x, frame.offsetWidth);
  const top = outer.top + within(y, frame.offsetHeight);
  return new DOMRect(
    left,
    top,
    outer.left + within(x + w, frame.offsetWidth) - left,
    outer.top + within(y + h, frame.offsetHeight) - top,
  );
}
const share = (at: { x: number; y: number }, box: DOMRect) => ({
  x: (at.x - box.left) / (box.width || 1),
  y: (at.y - box.top) / (box.height || 1),
});

/** The part of `section` at a window point over `target`, or undefined between parts. */
export function anchorAt(section: Element, target: Element, at: { x: number; y: number }) {
  const part = target.closest(`[${PART_ATTR}]`);
  if (!part || !section.contains(part)) return undefined;
  const name = part.getAttribute(PART_ATTR)!;
  const onPart = share(at, part.getBoundingClientRect());
  const frame = part.querySelector("iframe");
  const on = frame && pages.get(frame)?.on;
  const anchor: Anchor = on
    ? { part: name, element: on.name, ...share(at, boxInWindow(frame, on.box)), fallback: onPart }
    : { part: name, ...onPart };
  return {
    anchor,
    piece: name.startsWith(PIECE) ? name.slice(PIECE.length) : undefined,
  };
}

/** The anchor's place in `section`'s own pixels, or null while the section has no such part. */
export function anchorPoint(section: HTMLElement, anchor: Anchor) {
  const own = section.querySelector(`[${PART_ATTR}="${CSS.escape(anchor.part)}"]`);
  const { element } = anchor;
  const boxIn = (part: Element | null) => {
    const frame = part?.querySelector("iframe");
    return element && frame ? pages.get(frame)?.boxes?.get(element) : undefined;
  };
  // The bot may have moved the element to another piece.
  const part = boxIn(own)
    ? own
    : ([...section.querySelectorAll(`[${PART_ATTR}]`)].find((other) => boxIn(other)) ?? own);
  if (!part) return null;
  const frame = part.querySelector("iframe");
  const named = boxIn(part);
  const box = named && frame ? boxInWindow(frame, named) : part.getBoundingClientRect();
  const at = named || anchor.element === undefined ? anchor : (anchor.fallback ?? anchor);
  const outer = section.getBoundingClientRect();
  const zoom = outer.width / section.offsetWidth || 1;
  return {
    x: (box.left - outer.left + at.x * box.width) / zoom,
    y: (box.top - outer.top + at.y * box.height) / zoom,
  };
}
