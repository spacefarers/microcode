import * as NodeVM from "node:vm";

import type { DesktopFnDictationKeyEvent } from "@t3tools/contracts/ipc";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  createMacFnDictationController,
  POLLER_SCRIPT,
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

const FN = 0x800000;
const CMD = 0x100008;
const SHIFT = 0x20002;
/** What macOS puts on an arrow key's own events, Fn held or not. */
const ARROW = 0xa00000;

type KeyInput = { counted?: "keyDown"; fnKey?: boolean; leftKey?: boolean; flags: number };
const fnDown = (flags = FN): KeyInput => ({ fnKey: true, flags });
const fnUp = (flags = 0): KeyInput => ({ fnKey: false, flags });
const modifier = (flags: number): KeyInput => ({ flags });
const keyDown = (flags: number): KeyInput => ({ counted: "keyDown", leftKey: true, flags });
/** Neither an auto-repeat nor a key-up is counted as a key-down, but both carry the key's flags. */
const autorepeat = (flags: number): KeyInput => ({ flags });
const keyUp = (flags: number): KeyInput => ({ leftKey: false, flags });

/** Runs the poller with one array of key events between polls; the flags are the last event's. */
function pollerSignals(polls: ReadonlyArray<ReadonlyArray<KeyInput>>, initialFnKey = false) {
  const signals: string[] = [];
  let keyDowns = 0;
  let fnKey = initialFnKey;
  let leftKey = false;
  let flags = initialFnKey ? FN : 0;
  let poll = 0;
  NodeVM.runInNewContext(`${POLLER_SCRIPT}\nrun();`, {
    ObjC: { import: () => {} },
    console: { log: (line: string) => signals.push(line) },
    delay: () => {
      for (const input of polls[poll] ?? []) {
        if (input.counted) keyDowns += 1;
        fnKey = input.fnKey ?? fnKey;
        leftKey = input.leftKey ?? leftKey;
        flags = input.flags;
      }
      poll += 1;
    },
    $: {
      NSApplication: { sharedApplication: { setActivationPolicy: () => {} } },
      CGEventSourceCounterForEventType: () => keyDowns,
      CGEventSourceFlagsState: () => flags,
      CGEventSourceKeyState: (_state: number, key: number) =>
        (key === 63 && fnKey) || (key === 123 && leftKey),
      getppid: () => (poll > polls.length ? 1 : 2),
    },
  });
  expect(signals.shift()).toBe("ready");
  return signals;
}

describe("Fn key poller", () => {
  it.each([
    ["Fn on its own", [[fnDown()], [], [fnUp()]], ["down", "up"]],
    [
      "Fn right after an arrow key",
      [[keyDown(ARROW)], [keyUp(ARROW)], [], [fnDown()], [fnUp()]],
      ["down", "up"],
    ],
    [
      "Fn pressed as Shift is released",
      [[modifier(SHIFT)], [], [modifier(0), fnDown()], [fnUp()]],
      ["down", "up"],
    ],
    ["Fn+Backspace", [[fnDown()], [keyDown(FN)], [keyUp(FN)], [fnUp()]], ["down", "cancel"]],
    ["Fn then Command", [[fnDown()], [modifier(FN | CMD)], [modifier(FN)]], ["down", "cancel"]],
    ["Fn released as Command goes down", [[fnDown()], [], [fnUp(), modifier(CMD)]], ["down", "up"]],
    [
      "Fn+Left with Fn released first",
      [[fnDown()], [keyDown(ARROW)], [fnUp(), autorepeat(ARROW)], [keyUp(ARROW)], []],
      ["down", "cancel"],
    ],
  ])("reports %s", (_name, polls, expected) => {
    expect(pollerSignals(polls)).toEqual(expected);
  });

  it.each([
    ["an arrow key", [[keyDown(ARROW)], [autorepeat(ARROW)], [keyUp(ARROW)], []]],
    [
      "Command+Left with Command released first",
      [
        [modifier(CMD)],
        [keyDown(ARROW | CMD)],
        [modifier(0)],
        [autorepeat(ARROW)],
        [keyUp(ARROW)],
        [],
      ],
    ],
    [
      "Shift+Left with Shift released first",
      [[modifier(SHIFT)], [keyDown(ARROW | SHIFT)], [modifier(0)], [keyUp(ARROW)], []],
    ],
    [
      "Command+Fn with Command released first",
      [[modifier(CMD)], [fnDown(FN | CMD)], [modifier(FN)], [fnUp()]],
    ],
    ["Fn pressed over a held arrow", [[keyDown(ARROW)], [], [fnDown(ARROW)], [fnUp(ARROW)], []]],
    ["Fn pressed as a key is typed", [[keyDown(0), fnDown()], [], [fnUp()]]],
  ])("ignores %s", (_name, polls) => {
    expect(pollerSignals(polls)).toEqual([]);
  });

  it("ignores an Fn key already held when it starts", () => {
    expect(pollerSignals([[], [fnUp()], []], true)).toEqual([]);
  });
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
      { state: "up", blurred: true },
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
