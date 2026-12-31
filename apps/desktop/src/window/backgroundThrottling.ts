import type * as Electron from "electron";

// microcode: pop-out throttling follows visibility, not merely whether a pop-out exists
const holds = new WeakMap<Electron.WebContents, Set<string>>();

/**
 * Keeps a hidden page running while `reason` needs it. Chromium has one throttling switch per
 * page, so each feature holds it by name and throttling returns when the last hold is released.
 */
export function holdBackgroundThrottlingOff(
  contents: Electron.WebContents,
  reason: "frame-capture" | "thread-popouts",
  held: boolean,
): void {
  const reasons = holds.get(contents) ?? new Set<string>();
  holds.set(contents, reasons);
  if (held) reasons.add(reason);
  else reasons.delete(reason);
  contents.setBackgroundThrottling(reasons.size === 0);
}

/** A visible, unminimized pop-out is drawn by the main page and freezes if that page is throttled. */
export function threadPopoutNeedsUnthrottledRenderer(
  popout: Pick<Electron.BrowserWindow, "isDestroyed" | "isVisible" | "isMinimized">,
): boolean {
  return !popout.isDestroyed() && popout.isVisible() && !popout.isMinimized();
}

export function syncThreadPopoutThrottlingHold(
  contents: Electron.WebContents,
  popouts: Iterable<Pick<Electron.BrowserWindow, "isDestroyed" | "isVisible" | "isMinimized">>,
): void {
  let held = false;
  for (const popout of popouts) {
    if (threadPopoutNeedsUnthrottledRenderer(popout)) {
      held = true;
      break;
    }
  }
  holdBackgroundThrottlingOff(contents, "thread-popouts", held);
}
