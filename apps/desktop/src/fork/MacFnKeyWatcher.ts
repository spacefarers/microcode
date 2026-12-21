// oxlint-disable effecttsgo/node-builtin-import -- macOS platform boundary spawns the CoreGraphics Fn-key watcher via osascript.
// oxlint-disable effecttsgo/global-timers -- Focus grace timer coordinates child-process shutdown outside an Effect runtime.

import * as NodeChildProcess from "node:child_process";

import type { DesktopFnDictationKeyEvent } from "@t3tools/contracts";

export type MacFnKeySignal = "down" | "up" | "cancel";

export interface MacFnKeyProcessHandle {
  readonly stop: () => void;
}

export type StartMacFnKeyProcess = (
  onSignal: (signal: MacFnKeySignal) => void,
  onFailure: (error: Error) => void,
) => Promise<MacFnKeyProcessHandle>;

export const MAC_FN_BLUR_STOP_DELAY_MS = 3_000;

// CoreGraphics registers osascript as a foreground app; go background-only first to avoid a Dock tile.
// Starts tainted if Fn is already down when attached, and cancels if another key or modifier is
// pressed while Fn is held so Fn+Backspace / Fn+Arrow / Fn+F-key combos never trigger dictation.
const POLLER_SCRIPT = `
ObjC.import("AppKit");
$.NSApplication.sharedApplication.setActivationPolicy($.NSApplicationActivationPolicyProhibited);
ObjC.import("CoreGraphics");
ObjC.import("unistd");
function run() {
  const FN_MASK = 0x800000;
  const OTHER_MOD_MASK = 0x1e0000;
  const keyDowns = () => $.CGEventSourceCounterForEventType(0, $.kCGEventKeyDown);
  let state = ($.CGEventSourceFlagsState(0) & FN_MASK) !== 0 ? "tainted" : "idle";
  let downKeyDowns = keyDowns();
  let prevKeyDowns = downKeyDowns;
  console.log("ready");
  while ($.getppid() !== 1) {
    const flags = $.CGEventSourceFlagsState(0);
    const fn = (flags & FN_MASK) !== 0;
    const otherMod = (flags & OTHER_MOD_MASK) !== 0;
    const keys = keyDowns();
    if (state === "idle") {
      if (fn) {
        if (!otherMod && keys === prevKeyDowns) {
          state = "down";
          downKeyDowns = keys;
          console.log("down");
        } else {
          state = "tainted";
        }
      }
    } else if (state === "down") {
      if (!fn) {
        state = "idle";
        console.log(keys === downKeyDowns ? "up" : "cancel");
      } else if (otherMod || keys !== downKeyDowns) {
        state = "tainted";
        console.log("cancel");
      }
    } else if (!fn) {
      state = "idle";
    }
    prevKeyDowns = keys;
    delay(0.025);
  }
  return "orphaned";
}`;

export function startMacFnKeyProcess(
  onSignal: (signal: MacFnKeySignal) => void,
  onFailure: (error: Error) => void,
): Promise<MacFnKeyProcessHandle> {
  const poller = NodeChildProcess.spawn(
    "/usr/bin/osascript",
    ["-l", "JavaScript", "-e", POLLER_SCRIPT],
    { stdio: ["ignore", "ignore", "pipe"] },
  );

  return new Promise((resolve, reject) => {
    let settled = false;
    let stopped = false;
    let buffered = "";
    const stop = () => {
      if (stopped) return;
      stopped = true;
      poller.kill();
    };
    const fail = (error: Error) => {
      if (stopped) return;
      if (settled) {
        stop();
        onFailure(error);
        return;
      }
      settled = true;
      stop();
      reject(error);
    };

    poller.stderr.on("data", (chunk: Buffer) => {
      buffered += chunk.toString();
      const lines = buffered.split("\n");
      buffered = lines.pop() ?? "";
      for (const line of lines) {
        const message = line.trim();
        if (message === "ready" && !settled) {
          settled = true;
          resolve({ stop });
          continue;
        }
        if (!settled || stopped) continue;
        if (message !== "down" && message !== "up" && message !== "cancel") continue;
        try {
          onSignal(message);
        } catch {}
      }
    });
    poller.once("error", (error) => {
      fail(error);
    });
    poller.once("exit", (code) => {
      fail(new Error(`macOS Fn key watcher exited with code ${code}`));
    });
  });
}

export interface MacFnDictationController {
  readonly setEnabled: (enabled: boolean) => void;
  readonly setFocusedWindow: (windowId: string, windowName?: string) => void;
  readonly clearFocusedWindow: (windowId: string) => void;
  readonly dispose: () => void;
}

export function createMacFnDictationController(options: {
  readonly enabled: boolean;
  readonly onEvent: (event: DesktopFnDictationKeyEvent) => void;
  readonly onWarning?: (message: string, error: unknown) => void;
  readonly startProcess?: StartMacFnKeyProcess;
  readonly blurStopDelayMs?: number;
}): MacFnDictationController {
  const startProcess = options.startProcess ?? startMacFnKeyProcess;
  const blurStopDelayMs = options.blurStopDelayMs ?? MAC_FN_BLUR_STOP_DELAY_MS;

  let enabled = options.enabled;
  let disposed = false;
  let focused: { readonly id: string; readonly windowName: string | undefined } | null = null;
  let activeDown: { readonly windowName: string | undefined } | null = null;
  let handle: MacFnKeyProcessHandle | null = null;
  let starting = false;
  let generation = 0;
  let stopTimer: ReturnType<typeof setTimeout> | null = null;
  let failedForCurrentFocus = false;

  const clearStopTimer = () => {
    if (stopTimer !== null) {
      clearTimeout(stopTimer);
      stopTimer = null;
    }
  };

  const emit = (state: MacFnKeySignal, windowName: string | undefined) => {
    options.onEvent(windowName === undefined ? { state } : { state, windowName });
  };

  const releaseActiveDown = (state: "up" | "cancel") => {
    if (!activeDown) return;
    const { windowName } = activeDown;
    activeDown = null;
    emit(state, windowName);
  };

  const stopProcess = () => {
    clearStopTimer();
    generation += 1;
    starting = false;
    if (handle) {
      const current = handle;
      handle = null;
      current.stop();
    }
  };

  const ensureRunning = () => {
    if (disposed || !enabled || !focused || handle || starting || failedForCurrentFocus) return;
    clearStopTimer();
    starting = true;
    const runGeneration = ++generation;
    void startProcess(
      (signal) => {
        if (disposed || runGeneration !== generation || !enabled) return;
        if (signal === "down") {
          if (!focused) return;
          activeDown = { windowName: focused.windowName };
          emit("down", focused.windowName);
          return;
        }
        if (!activeDown) return;
        const { windowName } = activeDown;
        activeDown = null;
        emit(signal, windowName);
      },
      (error) => {
        if (runGeneration !== generation) return;
        handle = null;
        starting = false;
        failedForCurrentFocus = true;
        releaseActiveDown("up");
        options.onWarning?.("macOS Fn key watcher stopped unexpectedly", error);
      },
    ).then(
      (started) => {
        if (disposed || runGeneration !== generation || !enabled || !focused) {
          started.stop();
          return;
        }
        starting = false;
        handle = started;
      },
      (error) => {
        if (runGeneration !== generation) return;
        starting = false;
        failedForCurrentFocus = true;
        options.onWarning?.("Could not start macOS Fn key watcher", error);
      },
    );
  };

  const scheduleStop = () => {
    clearStopTimer();
    if (!handle && !starting) return;
    if (blurStopDelayMs <= 0) {
      stopProcess();
      return;
    }
    stopTimer = setTimeout(() => {
      stopTimer = null;
      if (!focused || !enabled || disposed) stopProcess();
    }, blurStopDelayMs);
  };

  return {
    setEnabled(next) {
      if (disposed || enabled === next) return;
      enabled = next;
      failedForCurrentFocus = false;
      if (enabled) {
        ensureRunning();
      } else {
        releaseActiveDown("cancel");
        stopProcess();
      }
    },
    setFocusedWindow(windowId, windowName) {
      if (disposed) return;
      clearStopTimer();
      failedForCurrentFocus = false;
      focused = { id: windowId, windowName };
      ensureRunning();
    },
    clearFocusedWindow(windowId) {
      if (disposed || focused?.id !== windowId) return;
      focused = null;
      releaseActiveDown("up");
      scheduleStop();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      focused = null;
      activeDown = null;
      stopProcess();
    },
  };
}
