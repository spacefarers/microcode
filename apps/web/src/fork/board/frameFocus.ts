import { useEffect } from "react";

/** A Tab that moves into a page is followed by the focus change at once. */
const TAB_MS = 300;

/**
 * Keeps a page on the Board from taking the keyboard by itself, as its scripts can: focus may move
 * into one only when the person points at it or tabs to it. Otherwise it goes back where it was,
 * so nothing typed elsewhere reaches the page and it cannot act as if the person were using it.
 */
export function useFrameFocus(board: React.RefObject<HTMLElement | null>) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows focus, which moves into a sandboxed page without an event the app could handle
  useEffect(() => {
    let last: Element | null = null;
    let tabbedAt = -Infinity;
    const focused = (event: FocusEvent) => {
      if (event.target instanceof Element && !(event.target instanceof HTMLIFrameElement))
        last = event.target;
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Tab") tabbedAt = performance.now();
    };
    const left = () => {
      const frame = document.activeElement;
      if (!(frame instanceof HTMLIFrameElement) || !board.current?.contains(frame)) return;
      if (frame.matches(":hover") || performance.now() - tabbedAt < TAB_MS) return;
      // A finger leaves no pointer over the page to check.
      if (window.matchMedia("(pointer: coarse)").matches) return;
      frame.blur();
      if (last instanceof HTMLElement && last.isConnected) last.focus({ preventScroll: true });
    };
    window.addEventListener("focusin", focused);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", left);
    return () => {
      window.removeEventListener("focusin", focused);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", left);
    };
  }, [board]);
}
