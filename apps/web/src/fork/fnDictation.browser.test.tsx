import type { DesktopBridge, DesktopFnDictationKeyEvent } from "@t3tools/contracts/ipc";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { expect, it, vi } from "vite-plus/test";
import { fakeTimers, render } from "../../test/render";
import { OwnerWindowContext } from "../lib/ownerWindow";
import { useDictationShortcut } from "../speech/useDictationShortcut";
import { clearFnDictationHold, FN_CHORD_GUARD_MS, FN_HOLD_THRESHOLD_MS } from "./fnDictation";

type ShortcutInput = Parameters<typeof useDictationShortcut>[0];

function installFnBridge() {
  let listener: ((event: DesktopFnDictationKeyEvent) => void) | null = null;
  const unsubscribe = vi.fn(() => {
    listener = null;
  });
  const previous = window.desktopBridge;
  window.desktopBridge = {
    ...(previous ?? ({} as DesktopBridge)),
    onFnDictationKey: (next) => {
      listener = next;
      return unsubscribe;
    },
  };
  return {
    emit: (event: DesktopFnDictationKeyEvent) => listener?.(event),
    unsubscribe,
    [Symbol.dispose]: () => {
      clearFnDictationHold();
      if (previous === undefined) delete window.desktopBridge;
      else window.desktopBridge = previous;
    },
  };
}

function Probe({
  speech,
  onLabel,
}: {
  speech: ShortcutInput["speech"];
  onLabel?: (label: string | null) => void;
}) {
  const label = useDictationShortcut({
    keybindings: DEFAULT_RESOLVED_KEYBINDINGS,
    speech,
    disabled: false,
    terminalOpen: false,
    modelPickerOpen: false,
  });
  onLabel?.(label);
  return null;
}

function actions(available = true) {
  const stop = vi.fn(async () => {});
  const cancel = vi.fn();
  return {
    available,
    state: { phase: "idle" as const, error: null, errorAction: null },
    start: vi.fn(async () => {}),
    prewarm: vi.fn(),
    stop,
    bindRecording: () => ({ stop, cancel }),
    cancel,
  };
}

it("holds Fn to record and stops on release in auto mode, and includes Fn in the shortcut label", async () => {
  using _timers = fakeTimers();
  using bridge = installFnBridge();
  const speech = actions();
  let label: string | null = null;
  await using _screen = await render(<Probe speech={speech} onLabel={(next) => (label = next)} />);
  expect(label).toContain("Fn /");

  using clock = vi.spyOn(performance, "now").mockReturnValue(0);
  bridge.emit({ state: "down" });
  expect(speech.prewarm).toHaveBeenCalledOnce();
  expect(speech.start).not.toHaveBeenCalled();

  vi.advanceTimersByTime(FN_CHORD_GUARD_MS);
  expect(speech.start).toHaveBeenCalledOnce();

  clock.mockReturnValue(FN_HOLD_THRESHOLD_MS + 50);
  bridge.emit({ state: "up" });
  await speech.start.mock.results[0]?.value;
  expect(speech.stop).toHaveBeenCalledOnce();
});

it("toggles hands-free recording on a quick Fn tap in auto mode and ignores Fn+key chords while recording", async () => {
  using _timers = fakeTimers();
  using bridge = installFnBridge();
  const speech = actions();
  await using screen = await render(<Probe speech={speech} />);
  using clock = vi.spyOn(performance, "now").mockReturnValue(0);

  bridge.emit({ state: "down" });
  clock.mockReturnValue(50);
  bridge.emit({ state: "up" });
  expect(speech.start).toHaveBeenCalledOnce();
  expect(speech.stop).not.toHaveBeenCalled();

  await screen.rerender(
    <Probe speech={{ ...speech, state: { ...speech.state, phase: "recording" } }} />,
  );

  // Fn+Backspace while dictating emits down -> cancel and must not stop the recording.
  bridge.emit({ state: "down" });
  bridge.emit({ state: "cancel" });
  expect(speech.stop).not.toHaveBeenCalled();

  // A clean Fn tap stops the hands-free recording.
  bridge.emit({ state: "down" });
  bridge.emit({ state: "up" });
  expect(speech.stop).toHaveBeenCalledOnce();
});

it("ignores Fn+key chords before and after the chord guard without leaving a recording running", async () => {
  using _timers = fakeTimers();
  using bridge = installFnBridge();
  const speech = actions();
  await using _screen = await render(<Probe speech={speech} />);

  // Cancel before chord guard: never starts recording.
  bridge.emit({ state: "down" });
  vi.advanceTimersByTime(FN_CHORD_GUARD_MS - 20);
  bridge.emit({ state: "cancel" });
  vi.advanceTimersByTime(FN_CHORD_GUARD_MS);
  expect(speech.start).not.toHaveBeenCalled();

  // Cancel after chord guard: cancels the started recording.
  bridge.emit({ state: "down" });
  vi.advanceTimersByTime(FN_CHORD_GUARD_MS);
  expect(speech.start).toHaveBeenCalledOnce();
  bridge.emit({ state: "cancel" });
  expect(speech.cancel).toHaveBeenCalledOnce();
});

it("drops a press the window loses focus in, but keeps what a hold recorded", async () => {
  using _timers = fakeTimers();
  using bridge = installFnBridge();
  const speech = actions();
  await using _screen = await render(<Probe speech={speech} />);
  using clock = vi.spyOn(performance, "now").mockReturnValue(0);

  // Fn+C opens Control Center before the watcher sees the C.
  bridge.emit({ state: "down" });
  clock.mockReturnValue(50);
  bridge.emit({ state: "up", blurred: true });
  vi.advanceTimersByTime(FN_CHORD_GUARD_MS);
  expect(speech.start).not.toHaveBeenCalled();

  clock.mockReturnValue(0);
  bridge.emit({ state: "down" });
  vi.advanceTimersByTime(FN_CHORD_GUARD_MS);
  clock.mockReturnValue(FN_HOLD_THRESHOLD_MS + 50);
  bridge.emit({ state: "up", blurred: true });
  await speech.start.mock.results[0]?.value;
  expect(speech.stop).toHaveBeenCalledOnce();
  expect(speech.cancel).not.toHaveBeenCalled();
});

it("routes pop-out Fn events only to the matching pop-out window", async () => {
  using _timers = fakeTimers();
  using bridge = installFnBridge();
  const popout = window.open("about:blank", "thread-popout-1", "popup,width=480,height=320");
  if (!popout) throw new Error("expected a pop-out window");
  using _popout = { [Symbol.dispose]: () => popout.close() };

  const mainSpeech = actions();
  const popoutSpeech = actions();
  await using _screen = await render(
    <>
      <Probe speech={mainSpeech} />
      <OwnerWindowContext value={popout}>
        <Probe speech={popoutSpeech} />
      </OwnerWindowContext>
    </>,
  );

  bridge.emit({ state: "down", windowName: "thread-popout-1" });
  vi.advanceTimersByTime(FN_CHORD_GUARD_MS);
  expect(mainSpeech.start).not.toHaveBeenCalled();
  expect(popoutSpeech.start).toHaveBeenCalledOnce();
});

it("holds the middle mouse button to record like Fn, and ignores links, other buttons and modifiers", async () => {
  using _timers = fakeTimers();
  using _bridge = installFnBridge();
  const speech = actions();
  await using screen = await render(
    <>
      <Probe speech={speech} />
      <p>Message</p>
      <a href="#link">Link</a>
    </>,
  );
  const mouse = (type: "mousedown" | "mouseup", name: string, init?: MouseEventInit) => {
    const event = new MouseEvent(type, { button: 1, bubbles: true, cancelable: true, ...init });
    screen.getByText(name).element().dispatchEvent(event);
    return event;
  };

  expect(mouse("mousedown", "Link").defaultPrevented).toBe(false);
  mouse("mouseup", "Link");
  for (const init of [
    { metaKey: true },
    { metaKey: true, button: 0 },
    { button: 0 },
    { button: 2 },
  ]) {
    expect(mouse("mousedown", "Message", init).defaultPrevented).toBe(false);
    mouse("mouseup", "Message", init);
  }
  vi.advanceTimersByTime(FN_CHORD_GUARD_MS);
  expect(speech.start).not.toHaveBeenCalled();
  expect(speech.prewarm).not.toHaveBeenCalled();

  using clock = vi.spyOn(performance, "now").mockReturnValue(0);
  expect(mouse("mousedown", "Message").defaultPrevented).toBe(true);
  vi.advanceTimersByTime(FN_CHORD_GUARD_MS);
  expect(speech.start).toHaveBeenCalledOnce();
  clock.mockReturnValue(FN_HOLD_THRESHOLD_MS + 50);
  mouse("mouseup", "Message");
  await speech.start.mock.results[0]?.value;
  expect(speech.stop).toHaveBeenCalledOnce();
});
