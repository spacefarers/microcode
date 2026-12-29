import type { DesktopFnDictationKeyEvent } from "@t3tools/contracts/ipc";

import { isElementOfAnyWindow } from "../lib/ownerWindow";

/** Where a middle click already means something: links and tabs open or close, a remote page gets it. */
const OWN_MIDDLE_CLICK =
  "a, button, summary, canvas, [role=button], [role=link], [role=tab], [role=menuitem], [role=option]";

type Listeners = { users: number; readonly dispose: () => void };
const byWindow = new Map<Window, Listeners>();

/** Reports the middle mouse button in `view` as presses of the Fn key; returns how to stop. */
export function listenForMiddleClick(
  view: Window,
  emit: (event: DesktopFnDictationKeyEvent) => void,
): () => void {
  let listeners = byWindow.get(view);
  if (!listeners) {
    const windowName = view === window ? "" : view.name;
    let pressed = false;
    const release = (state: "up" | "cancel") => {
      if (!pressed) return;
      pressed = false;
      emit({ state, windowName });
    };
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    view.addEventListener(
      "mousedown",
      (event) => {
        if (event.button !== 1) {
          // Another button turns the press into something else, as another key does for Fn.
          release("cancel");
          return;
        }
        if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        if (!isElementOfAnyWindow(event.target) || event.target.closest(OWN_MIDDLE_CLICK)) return;
        // Keeps autoscroll and paste from starting, and focus in the composer.
        event.preventDefault();
        pressed = true;
        emit({ state: "down", windowName });
      },
      options,
    );
    view.addEventListener("mouseup", (event) => event.button === 1 && release("up"), options);
    view.addEventListener("blur", () => release("cancel"), { signal: controller.signal });
    listeners = { users: 0, dispose: () => controller.abort() };
    byWindow.set(view, listeners);
  }
  const current = listeners;
  current.users += 1;
  return () => {
    current.users -= 1;
    if (current.users > 0) return;
    current.dispose();
    byWindow.delete(view);
  };
}
