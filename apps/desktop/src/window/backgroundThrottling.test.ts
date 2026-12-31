import type * as Electron from "electron";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  holdBackgroundThrottlingOff,
  syncThreadPopoutThrottlingHold,
  threadPopoutNeedsUnthrottledRenderer,
} from "./backgroundThrottling.ts";

function popout(state: {
  destroyed?: boolean;
  visible?: boolean;
  minimized?: boolean;
}): Pick<Electron.BrowserWindow, "isDestroyed" | "isVisible" | "isMinimized"> {
  return {
    isDestroyed: () => state.destroyed ?? false,
    isVisible: () => state.visible ?? true,
    isMinimized: () => state.minimized ?? false,
  };
}

function contents() {
  return { setBackgroundThrottling: vi.fn() } as unknown as Electron.WebContents;
}

describe("thread pop-out background throttling", () => {
  it("needs the main renderer only while a pop-out is visible and not minimized", () => {
    expect(threadPopoutNeedsUnthrottledRenderer(popout({}))).toBe(true);
    expect(threadPopoutNeedsUnthrottledRenderer(popout({ visible: false }))).toBe(false);
    expect(threadPopoutNeedsUnthrottledRenderer(popout({ minimized: true }))).toBe(false);
    expect(threadPopoutNeedsUnthrottledRenderer(popout({ destroyed: true }))).toBe(false);
  });

  it("holds while any pop-out is visible and restores throttling when none are", () => {
    const webContents = contents();
    const visible = popout({});
    const minimized = popout({ minimized: true, visible: false });

    syncThreadPopoutThrottlingHold(webContents, [visible, minimized]);
    expect(webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(false);

    syncThreadPopoutThrottlingHold(webContents, [minimized]);
    expect(webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(true);

    syncThreadPopoutThrottlingHold(webContents, [popout({}), minimized]);
    expect(webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(false);

    syncThreadPopoutThrottlingHold(webContents, []);
    expect(webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(true);
  });

  it("keeps a frame-capture hold after the last visible pop-out goes away", () => {
    const webContents = contents();
    holdBackgroundThrottlingOff(webContents, "frame-capture", true);
    syncThreadPopoutThrottlingHold(webContents, [popout({})]);
    syncThreadPopoutThrottlingHold(webContents, [popout({ minimized: true, visible: false })]);
    expect(webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(false);

    holdBackgroundThrottlingOff(webContents, "frame-capture", false);
    expect(webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(true);
  });
});
