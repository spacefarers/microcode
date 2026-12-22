import * as Electron from "electron";

import { mayCapture } from "./capturingTabs.ts";
import { HIDDEN_BY_CLOSE_CHANNEL } from "../ipc/channels.ts";

/** A meeting or a video in a browser tab, which closing the window has always ended. */
const playsInTab = (window: Electron.BrowserWindow) =>
  Electron.webContents
    .getAllWebContents()
    .some(
      (contents) =>
        contents.hostWebContents === window.webContents &&
        (contents.isCurrentlyAudible() || mayCapture(contents)),
    );

/**
 * A closed Mac window takes the page and its connections with it, though the app stays in the Dock.
 * Hidden, it still tells servers when the person is at the computer and shows bots' questions.
 */
export function hideInsteadOfClosing(window: Electron.BrowserWindow, event: Electron.Event): void {
  if (playsInTab(window)) return;
  event.preventDefault();
  window.webContents.send(HIDDEN_BY_CLOSE_CHANNEL);
  if (!window.isFullScreen()) {
    window.hide();
    return;
  }
  // Hidden while full screen, a window leaves an empty black Space behind.
  window.once("leave-full-screen", () => window.hide());
  window.setFullScreen(false);
}
