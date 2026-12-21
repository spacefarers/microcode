import type { DesktopFnDictationKeyEvent } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  createMacFnDictationController,
  type MacFnKeySignal,
  type StartMacFnKeyProcess,
} from "./MacFnKeyWatcher.ts";

function makeFakeProcessFactory() {
  const launches: Array<{
    emit: (signal: MacFnKeySignal) => void;
    fail: (error: Error) => void;
    stop: ReturnType<typeof vi.fn<() => void>>;
  }> = [];

  const startProcess: StartMacFnKeyProcess = (onSignal, onFailure) => {
    const stop = vi.fn<() => void>();
    launches.push({ emit: onSignal, fail: onFailure, stop });
    return Promise.resolve({ stop });
  };

  return { launches, startProcess };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("createMacFnDictationController", () => {
  it("starts only while a Microcode window is focused and stops after the blur grace window", async () => {
    vi.useFakeTimers();
    const events: DesktopFnDictationKeyEvent[] = [];
    const { launches, startProcess } = makeFakeProcessFactory();
    const controller = createMacFnDictationController({
      enabled: true,
      onEvent: (event) => events.push(event),
      startProcess,
      blurStopDelayMs: 1_000,
    });

    expect(launches).toHaveLength(0);

    controller.setFocusedWindow("main");
    await Promise.resolve();
    expect(launches).toHaveLength(1);

    launches[0]!.emit("down");
    launches[0]!.emit("up");
    expect(events).toEqual([{ state: "down" }, { state: "up" }]);

    controller.clearFocusedWindow("main");
    launches[0]!.emit("down");
    expect(events).toHaveLength(2);
    expect(launches[0]!.stop).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1_000);
    expect(launches[0]!.stop).toHaveBeenCalledOnce();
  });

  it("releases an active Fn hold on blur and routes pop-out focus by windowName", async () => {
    vi.useFakeTimers();
    const events: DesktopFnDictationKeyEvent[] = [];
    const { launches, startProcess } = makeFakeProcessFactory();
    const controller = createMacFnDictationController({
      enabled: true,
      onEvent: (event) => events.push(event),
      startProcess,
      blurStopDelayMs: 1_000,
    });

    controller.setFocusedWindow("main");
    await Promise.resolve();
    launches[0]!.emit("down");
    controller.clearFocusedWindow("main");

    // Switching straight to a thread pop-out reuses the running watcher without restarting it.
    controller.setFocusedWindow("popout-1", "popout-1");
    vi.advanceTimersByTime(2_000);
    expect(launches).toHaveLength(1);
    expect(launches[0]!.stop).not.toHaveBeenCalled();

    launches[0]!.emit("down");
    launches[0]!.emit("cancel");
    expect(events).toEqual([
      { state: "down" },
      { state: "up" },
      { state: "down", windowName: "popout-1" },
      { state: "cancel", windowName: "popout-1" },
    ]);
  });

  it("cancels an active press and stops immediately when disabled in settings", async () => {
    const events: DesktopFnDictationKeyEvent[] = [];
    const { launches, startProcess } = makeFakeProcessFactory();
    const controller = createMacFnDictationController({
      enabled: true,
      onEvent: (event) => events.push(event),
      startProcess,
    });

    controller.setFocusedWindow("main");
    await Promise.resolve();
    launches[0]!.emit("down");

    controller.setEnabled(false);
    expect(events).toEqual([{ state: "down" }, { state: "cancel" }]);
    expect(launches[0]!.stop).toHaveBeenCalledOnce();

    controller.setEnabled(true);
    await Promise.resolve();
    expect(launches).toHaveLength(2);
    controller.dispose();
    expect(launches[1]!.stop).toHaveBeenCalledOnce();
  });

  it("stops retrying after an unexpected watcher failure until focus returns", async () => {
    const events: DesktopFnDictationKeyEvent[] = [];
    const onWarning = vi.fn();
    const { launches, startProcess } = makeFakeProcessFactory();
    const controller = createMacFnDictationController({
      enabled: true,
      onEvent: (event) => events.push(event),
      onWarning,
      startProcess,
    });

    controller.setFocusedWindow("main");
    await Promise.resolve();
    launches[0]!.emit("down");
    launches[0]!.fail(new Error("osascript crashed"));
    expect(events).toEqual([{ state: "down" }, { state: "up" }]);
    expect(onWarning).toHaveBeenCalledOnce();
    expect(launches).toHaveLength(1);

    controller.clearFocusedWindow("main");
    controller.setFocusedWindow("main");
    await Promise.resolve();
    expect(launches).toHaveLength(2);
  });
});
