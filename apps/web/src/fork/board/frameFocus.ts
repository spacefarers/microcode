import { useEffect } from "react";

/** Nobody types a word and presses inside a page this soon after. */
const TYPING_MS = 1000;
/** Past this, the browser no longer counts the person's last input here as recent. */
const ACTIVATION_MS = 5000;

/**
 * Keeps a page on the Board from taking the keyboard by itself, as its scripts can. Its own page
 * already refuses that (see piecePage.ts); this holds even for one that gets around it. A real press
 * inside a page tells the app nothing but that its window was just used, so focus may move into one
 * unless the person was typing here a moment ago, or has used nothing at all. Otherwise it goes back.
 */
export function useFrameFocus(board: React.RefObject<HTMLElement | null>) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows focus, which moves into a sandboxed page without an event the app could handle
  useEffect(() => {
    let last: Element | null = null;
    let typedAt = -Infinity;
    let usedAt = -Infinity;
    const focused = (event: FocusEvent) => {
      if (event.target instanceof Element && !(event.target instanceof HTMLIFrameElement))
        last = event.target;
    };
    const used = (event: Event) => {
      usedAt = performance.now();
      // Tab moves into a page on purpose.
      if (event instanceof KeyboardEvent) typedAt = event.key === "Tab" ? -Infinity : usedAt;
    };
    const left = () => {
      const frame = document.activeElement;
      if (!(frame instanceof HTMLIFrameElement) || !board.current?.contains(frame)) return;
      const now = performance.now();
      const pressed = navigator.userActivation?.isActive !== false;
      if (now - typedAt > TYPING_MS && (pressed || now - usedAt < ACTIVATION_MS)) return;
      const back = last;
      // Once this change is over: handed back during it, focus would still end up in the page.
      setTimeout(() => {
        if (document.activeElement !== frame) return;
        frame.blur();
        window.focus();
        if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
      });
    };
    window.addEventListener("focusin", focused);
    window.addEventListener("keydown", used, true);
    window.addEventListener("pointerdown", used, true);
    window.addEventListener("blur", left);
    return () => {
      window.removeEventListener("focusin", focused);
      window.removeEventListener("keydown", used, true);
      window.removeEventListener("pointerdown", used, true);
      window.removeEventListener("blur", left);
    };
  }, [board]);
}
