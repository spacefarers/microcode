import type { PointerEvent as ReactPointerEvent } from "react";

/** Set on the Board while a press or Space is held, so live visuals let the pointer through. */
export const HELD_ATTR = "data-board-held";
export const BOARD_ATTR = "data-board";

/** Pixels a press may wander and still be a click. */
export const CLICK_SLOP = 4;

let holds = 0;
/** Keeps live visuals from taking the pointer until the returned function runs. */
export function holdBoard(within: Element) {
  const board = within.closest(`[${BOARD_ATTR}]`);
  holds++;
  board?.setAttribute(HELD_ATTR, "");
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    if (--holds === 0) board?.removeAttribute(HELD_ATTR);
  };
}

/** Whether the Board has the pointer, such as for a Space-drag. */
export const isHeld = (within: Element) => within.closest(`[${HELD_ATTR}]`) !== null;

/**
 * The one way anything on the Board follows the pointer: cards, comments, panning and selecting.
 * Distances run from the press itself, in screen pixels, so a threshold is caught up once passed
 * and nothing drifts. The pointer is captured, so moves and the release still arrive over a live
 * visual, whose page would otherwise swallow them.
 */
export function followPointer(
  press:
    | ReactPointerEvent
    /** A press inside a live visual, which its page handed over. */
    | { readonly currentTarget: Element; readonly clientX: number; readonly clientY: number },
  options: {
    readonly onMove: (dx: number, dy: number) => void;
    /** `moved` is whether the press ever passed the threshold. */
    readonly onEnd: (moved: boolean) => void;
    /** Pixels before a press counts as a drag; a shorter one stays a click. */
    readonly threshold?: number;
  },
) {
  const { onMove, onEnd, threshold = 0 } = options;
  const { currentTarget: element, clientX, clientY } = press;
  const pointerId = "pointerId" in press ? press.pointerId : null;
  const release = holdBoard(element);
  let moved = false;
  const capture = () => {
    // Fails only when the pointer is already gone, and then no move follows either.
    if (pointerId !== null && element.isConnected) element.setPointerCapture(pointerId);
  };
  // Capturing sends the click to `element`, so a press that may still be a click waits.
  if (threshold === 0) {
    if ("preventDefault" in press) press.preventDefault();
    capture();
  }
  const move = (next: PointerEvent) => {
    if (pointerId !== null && next.pointerId !== pointerId) return;
    if (next.buttons === 0) return end();
    const dx = next.clientX - clientX;
    const dy = next.clientY - clientY;
    if (!moved) {
      if (Math.hypot(dx, dy) < threshold) return;
      moved = true;
      if (threshold > 0) capture();
    }
    onMove(dx, dy);
  };
  const end = (last?: PointerEvent) => {
    if (last && pointerId !== null && last.pointerId !== pointerId) return;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    release();
    onEnd(moved);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}

/** Whether something the person is working in under the wheel can still scroll that way. */
export function scrollsInside(target: Element, within: Element, dx: number, dy: number) {
  const active = target.ownerDocument.activeElement;
  for (let node: Element | null = target; node && node !== within; node = node.parentElement) {
    if (!active || !node.contains(active)) continue;
    const style = getComputedStyle(node);
    const can = (overflow: string, at: number, room: number, delta: number) =>
      delta !== 0 && /auto|scroll/.test(overflow) && (delta < 0 ? at > 0 : at < room - 1);
    if (
      can(style.overflowY, node.scrollTop, node.scrollHeight - node.clientHeight, dy) ||
      can(style.overflowX, node.scrollLeft, node.scrollWidth - node.clientWidth, dx)
    )
      return true;
  }
  return false;
}
