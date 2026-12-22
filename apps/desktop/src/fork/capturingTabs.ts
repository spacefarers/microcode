import type * as Electron from "electron";

const capturing = new WeakSet<Electron.WebContents>();

/** Remembers that a page was let use the camera, microphone or screen, until it navigates away. */
export const noteCapture =
  (contents: Electron.WebContents | null, callback: (allowed: boolean) => void) =>
  (allowed: boolean): void => {
    if (allowed && contents && !contents.isDestroyed() && !capturing.has(contents)) {
      capturing.add(contents);
      contents.once("did-navigate", () => capturing.delete(contents));
    }
    callback(allowed);
  };

export const mayCapture = (contents: Electron.WebContents): boolean => capturing.has(contents);
