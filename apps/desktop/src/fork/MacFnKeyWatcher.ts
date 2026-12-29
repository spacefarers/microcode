// oxlint-disable effecttsgo/node-builtin-import -- macOS platform boundary spawns the CoreGraphics Fn-key watcher via osascript.
// oxlint-disable effecttsgo/global-timers -- Focus grace timer coordinates child-process shutdown outside an Effect runtime.

import * as NodeChildProcess from "node:child_process";

import type { DesktopFnDictationKeyEvent } from "@t3tools/contracts/ipc";

export type MacFnKeySignal = "down" | "up" | "cancel";

export interface MacFnKeyProcessHandle {
  readonly stop: () => void;
}

export type StartMacFnKeyProcess = (
  onSignal: (signal: MacFnKeySignal) => void,
  onFailure: (error: Error) => void,
) => Promise<MacFnKeyProcessHandle>;

const MAC_FN_BLUR_STOP_DELAY_MS = 3_000;

// CoreGraphics registers osascript as a foreground app; go background-only first to avoid a Dock tile.
// Reads the Fn key itself, not the Fn flag: arrow, navigation and F-keys raise that flag too, and it
// can stay up after they are let go, so Command+Left could end looking like Fn. Another key pressed
// with Fn makes it a shortcut, as does one of those (codes 96 up) already held; a letter may linger.
export const POLLER_SCRIPT = `
ObjC.import("AppKit");
$.NSApplication.sharedApplication.setActivationPolicy($.NSApplicationActivationPolicyProhibited);
ObjC.import("CoreGraphics");
ObjC.import("unistd");
function run() {
  const HID_STATE = 1;
  const FN_KEY = 63;
  const OTHER_MOD_MASK = 0x1e0000;
  const FIRST_FUNCTION_KEY = 96;
  const held = (key) => Boolean($.CGEventSourceKeyState(HID_STATE, key));
  const fnKey = () => held(FN_KEY);
  const functionKeyHeld = () => {
    for (let key = FIRST_FUNCTION_KEY; key < 128; key += 1) {
      if (held(key)) return true;
    }
    return false;
  };
  const keyDowns = () => $.CGEventSourceCounterForEventType(0, $.kCGEventKeyDown);
  let state = fnKey() ? "tainted" : "idle";
  let prevKeyDowns = keyDowns();
  console.log("ready");
  while ($.getppid() !== 1) {
    const fn = fnKey();
    const otherMod = ($.CGEventSourceFlagsState(0) & OTHER_MOD_MASK) !== 0;
    const keys = keyDowns();
    const typed = keys !== prevKeyDowns;
    if (state === "idle") {
      if (fn) {
        state = otherMod || typed || functionKeyHeld() ? "tainted" : "down";
        if (state === "down") console.log("down");
      }
    } else if (state === "down") {
      if (typed || (fn && otherMod)) {
        state = fn ? "tainted" : "idle";
        console.log("cancel");
      } else if (!fn) {
        state = "idle";
        console.log("up");
      }
    } else if (!fn) {
      state = "idle";
    }
    prevKeyDowns = keys;
    delay(0.025);
  }
  return "orphaned";
}`;

function startMacFnKeyProcess(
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

  const emit = (state: MacFnKeySignal, windowName: string | undefined, blurred = false) => {
    options.onEvent({
      state,
      ...(blurred ? { blurred: true as const } : {}),
      ...(windowName === undefined ? {} : { windowName }),
    });
  };

  const releaseActiveDown = (state: "up" | "cancel", blurred = false) => {
    if (!activeDown) return;
    const { windowName } = activeDown;
    activeDown = null;
    emit(state, windowName, blurred);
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
      releaseActiveDown("up", true);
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
