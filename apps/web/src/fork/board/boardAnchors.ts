/**
 * Anything on the Board can be commented on. Components only mark what they show with
 * `boardAnchor(label)`; the canvas reads the marks around whatever is hovered or focused.
 */
export const boardAnchor = (label: string) => ({
  "data-board-anchor": label.length > 200 ? `${label.slice(0, 199)}…` : label,
  tabIndex: 0,
});

/** Marks an element as belonging to a topic (or, with null, to the whole Board). */
export const boardScope = (topicId: string | null) => ({ "data-board-topic": topicId ?? "" });

export interface BoardTarget {
  /** Labels from the outermost mark to the innermost. */
  readonly anchor: readonly string[];
  /** The topic it belongs to; null for the whole Board. */
  readonly topicId: string | null;
  /** The innermost marked element, to place the comment beside; null on empty canvas. */
  readonly element: Element | null;
}

export function boardTargetOf(start: Element | null, root: Element): BoardTarget {
  const anchor: string[] = [];
  let element: Element | null = null;
  let topicId: string | null = null;
  let topicSeen = false;
  for (let node = start; node && node !== root; node = node.parentElement) {
    const label = node.getAttribute("data-board-anchor");
    if (label !== null) {
      anchor.unshift(label);
      element ??= node;
    }
    const topic = node.getAttribute("data-board-topic");
    if (topic !== null && !topicSeen) {
      topicSeen = true;
      topicId = topic === "" ? null : topic;
    }
  }
  return { anchor, topicId, element };
}

/** Controls that keep their own clicks and keys. */
export const isInteractive = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest(
    "button, a, input, textarea, select, [contenteditable=''], [contenteditable='true'], [data-board-no-comment]",
  ) !== null;

/** Keys for shown data that has no ids: its content, numbered when it repeats. */
export function keyed<T>(
  items: readonly T[],
  label: (item: T) => string = (item) => JSON.stringify(item),
) {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = label(item);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return { key: count === 0 ? base : `${base}#${count}`, item };
  });
}
