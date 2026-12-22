import * as Schema from "effect/Schema";

/**
 * Where a comment sits on a card: on one of its components, at a share of that component's size.
 * The comment then stays on it when the card grows, narrows or gains parts above it.
 */
export const Anchor = Schema.Struct({
  part: Schema.String,
  /** The block of the component's text, such as its third paragraph. */
  block: Schema.optional(Schema.Number),
  x: Schema.Number,
  y: Schema.Number,
});
export type Anchor = typeof Anchor.Type;

const PART_ATTR = "data-board-part";
/** Marks an element as a component comments can sit on. The name must stay the same between renders. */
export const partProps = (name: string) => ({ [PART_ATTR]: name });

/** Names a piece of code on a card, so a comment on it can say which. */
const PIECE = "piece:";
export const pieceProps = (name: string) => partProps(PIECE + name);
export function pieceAt(target: Element) {
  const part = target.closest(`[${PART_ATTR}]`)?.getAttribute(PART_ATTR);
  return part?.startsWith(PIECE) ? part.slice(PIECE.length) : undefined;
}

const blocksOf = (part: Element) => [...(part.querySelector(".chat-markdown")?.children ?? [])];

/** The component of `card` at a window point over `target`, or undefined between components. */
export function anchorAt(card: Element, target: Element, at: { x: number; y: number }) {
  const part = target.closest(`[${PART_ATTR}]`);
  if (!part || !card.contains(part)) return undefined;
  const blocks = blocksOf(part);
  const block = blocks.findIndex((element) => element.contains(target));
  const box = (blocks[block] ?? part).getBoundingClientRect();
  const anchor: Anchor = {
    part: part.getAttribute(PART_ATTR)!,
    ...(block === -1 ? {} : { block }),
    x: (at.x - box.left) / box.width,
    y: (at.y - box.top) / box.height,
  };
  return anchor;
}

/** The anchor's place in `card`'s own pixels, or null while the card has no such component. */
export function anchorPoint(card: HTMLElement, anchor: Anchor) {
  const part = card.querySelector(`[${PART_ATTR}="${CSS.escape(anchor.part)}"]`);
  if (!part) return null;
  const element = (anchor.block === undefined ? undefined : blocksOf(part)[anchor.block]) ?? part;
  const box = element.getBoundingClientRect();
  const outer = card.getBoundingClientRect();
  const zoom = outer.width / card.offsetWidth || 1;
  return {
    x: (box.left - outer.left + anchor.x * box.width) / zoom,
    y: (box.top - outer.top + anchor.y * box.height) / zoom,
  };
}
