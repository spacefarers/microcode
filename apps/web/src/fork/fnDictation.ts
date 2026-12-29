import type { DesktopFnDictationKeyEvent } from "@t3tools/contracts/ipc";
import type { VoiceShortcutMode } from "@t3tools/contracts/settings";
import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { useEffect, useRef, type RefObject } from "react";

import { isCommandPaletteOpen } from "../commandPaletteBus";
import { useClientSettings } from "../hooks/useSettings";
import { formatShortcutKeyLabel } from "../keybindings";
import { isElementOfAnyWindow } from "../lib/ownerWindow";
import { listenForMiddleClick } from "./middleClickDictation";

export const FN_CHORD_GUARD_MS = 100;
export const FN_HOLD_THRESHOLD_MS = 300;

export type FnDictationSpeechActions = {
  available: boolean;
  state: VoiceInputState;
  start(): Promise<void>;
  prewarm?(): void;
  /** Opens the microphone ahead; the result closes it if the press is not dictation. */
  warmCapture?(): (() => void) | undefined;
  stop(): Promise<void>;
  bindRecording(): { stop(): Promise<void>; cancel(): void };
  cancel(): void;
};

type FnTargetReader = () => {
  readonly view: Window;
  readonly speech: FnDictationSpeechActions;
  readonly disabled: boolean;
  readonly mode: VoiceShortcutMode;
  readonly enabled: boolean;
  readonly ownsShortcut: () => boolean;
  /** Sends the draft once this dictation's words land; false when nothing was queued. */
  readonly sendAfterDictation?: (() => boolean) | undefined;
};

type FnStartedRecording = {
  readonly starting: Promise<void>;
  readonly recording: { stop(): Promise<void>; cancel(): void };
};

type FnActivePress =
  | {
      readonly kind: "starting";
      readonly windowName: string;
      readonly generation: number;
      readonly startedAt: number;
      readonly mode: VoiceShortcutMode;
      readonly sendAfterDictation: (() => boolean) | undefined;
      timer: ReturnType<typeof setTimeout> | null;
      started: FnStartedRecording | null;
      readonly releaseCapture: (() => void) | undefined;
      readonly begin: () => FnStartedRecording;
    }
  | {
      readonly kind: "stopping";
      readonly windowName: string;
      readonly generation: number;
      readonly stop: () => Promise<void>;
    };

const targets = new Map<symbol, FnTargetReader>();
let unsubscribeBridge: (() => void) | null = null;
let fnPress: FnActivePress | null = null;
let fnGeneration = 0;

function viewWindowName(view: Window): string {
  return view === window ? "" : view.name;
}

function shouldFinishOnRelease(mode: VoiceShortcutMode, elapsedMs: number): boolean {
  return mode === "hold" || (mode === "auto" && elapsedMs >= FN_HOLD_THRESHOLD_MS);
}

export function hasFnDictationBridge(): boolean {
  return (
    typeof window !== "undefined" && typeof window.desktopBridge?.onFnDictationKey === "function"
  );
}

export function formatDictationShortcutLabel(
  chordLabel: string | null,
  fnEnabled: boolean,
): string | null {
  if (!fnEnabled || !hasFnDictationBridge()) return chordLabel;
  const fnKey = formatShortcutKeyLabel("fn");
  return chordLabel ? `${fnKey} / ${chordLabel}` : fnKey;
}

export function hasStartedFnDictationHold(): boolean {
  return fnPress?.kind === "starting" && fnPress.started !== null;
}

function clearPendingTimer(press: FnActivePress | null) {
  if (press?.kind === "starting" && press.timer !== null) {
    clearTimeout(press.timer);
    press.timer = null;
  }
}

function abandonPress(press: FnActivePress | null) {
  clearPendingTimer(press);
  if (press?.kind === "starting" && !press.started) press.releaseCapture?.();
}

/** Losing focus this early is Fn+C or the like opening something, not a tap or a hold. */
function isUnfinishedTap(press: FnActivePress | null): boolean {
  return press?.kind === "starting" && performance.now() - press.startedAt < FN_HOLD_THRESHOLD_MS;
}

function detachIfIdle() {
  if (targets.size === 0 && fnPress === null && unsubscribeBridge) {
    const release = unsubscribeBridge;
    unsubscribeBridge = null;
    release();
  }
}

export function clearFnDictationHold(): void {
  abandonPress(fnPress);
  fnPress = null;
  fnGeneration += 1;
  detachIfIdle();
}

export function cancelFnDictationHold(): void {
  const press = fnPress;
  abandonPress(press);
  fnPress = null;
  fnGeneration += 1;
  if (press?.kind === "starting" && press.started) {
    press.started.recording.cancel();
  }
  detachIfIdle();
}

function findOwnerForWindow(windowName: string) {
  for (const read of targets.values()) {
    const entry = read();
    if (viewWindowName(entry.view) !== windowName) continue;
    if (entry.ownsShortcut()) return entry;
  }
  return null;
}

function handleFnDictationKeyEvent(event: DesktopFnDictationKeyEvent): void {
  const eventWindowName = event.windowName ?? "";

  if (event.state === "cancel" || (event.blurred && isUnfinishedTap(fnPress))) {
    if (!fnPress || fnPress.windowName !== eventWindowName) return;
    const press = fnPress;
    abandonPress(press);
    fnPress = null;
    if (press.kind === "starting" && press.started) {
      fnGeneration += 1;
      press.started.recording.cancel();
    }
    detachIfIdle();
    return;
  }

  if (event.state === "up") {
    if (!fnPress || fnPress.windowName !== eventWindowName) return;
    const press = fnPress;
    clearPendingTimer(press);
    fnPress = null;
    if (press.kind === "stopping") {
      void press.stop();
      detachIfIdle();
      return;
    }
    const elapsedMs = performance.now() - press.startedAt;
    if (press.started) {
      const started = press.started;
      if (shouldFinishOnRelease(press.mode, elapsedMs)) {
        void started.starting.then(() => {
          if (fnGeneration !== press.generation) return;
          // A release that stops the dictation sends it too, when the target can send.
          if (press.sendAfterDictation?.()) return;
          return started.recording.stop();
        });
      }
    } else if (press.mode === "auto" || press.mode === "toggle") {
      void press.begin().starting;
    } else {
      press.releaseCapture?.();
    }
    detachIfIdle();
    return;
  }

  // state === "down"
  abandonPress(fnPress);
  fnPress = null;

  const owner = findOwnerForWindow(eventWindowName);
  if (!owner || !owner.enabled) return;
  if (
    isCommandPaletteOpen(owner.view) ||
    (isElementOfAnyWindow(owner.view.document.activeElement) &&
      owner.view.document.activeElement.closest("[data-keybinding-capture]"))
  ) {
    return;
  }

  const { speech, disabled, mode } = owner;
  if (speech.state.phase === "recording") {
    fnGeneration += 1;
    const recording = speech.bindRecording();
    fnPress = {
      kind: "stopping",
      windowName: eventWindowName,
      generation: fnGeneration,
      stop: () => recording.stop(),
    };
    return;
  }

  const canStart = speech.state.phase === "idle" || speech.state.phase === "error";
  if (!canStart || !speech.available || disabled) return;

  speech.prewarm?.();
  const releaseCapture = speech.warmCapture?.();
  fnGeneration += 1;
  const generation = fnGeneration;
  const begin = (): FnStartedRecording => {
    const starting = speech.start();
    const recording = speech.bindRecording();
    return { starting, recording };
  };
  const press: Extract<FnActivePress, { kind: "starting" }> = {
    kind: "starting",
    windowName: eventWindowName,
    generation,
    startedAt: performance.now(),
    mode,
    sendAfterDictation: owner.sendAfterDictation,
    timer: null,
    started: null,
    releaseCapture,
    begin,
  };
  press.timer = setTimeout(() => {
    if (fnPress !== press || fnGeneration !== generation) return;
    press.timer = null;
    press.started = press.begin();
  }, FN_CHORD_GUARD_MS);
  fnPress = press;
}

function ensureSubscribed() {
  if (unsubscribeBridge || !hasFnDictationBridge()) return;
  unsubscribeBridge = window.desktopBridge!.onFnDictationKey!(handleFnDictationKeyEvent);
}

export function useFnDictationEnabled(): boolean {
  const setting = useClientSettings((settings) => settings.voiceFnShortcutEnabled);
  return setting === true;
}

export function useFnDictationTarget(
  idRef: RefObject<symbol>,
  read: FnTargetReader,
  active: boolean,
): void {
  const latestRead = useRef(read);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes committed dictation target callbacks to the Fn bridge registry
  useEffect(() => {
    latestRead.current = read;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes this dictation target to the macOS desktop Fn key bridge
  useEffect(() => {
    if (!active || !hasFnDictationBridge()) return;
    const id = idRef.current;
    targets.set(id, () => latestRead.current());
    ensureSubscribed();
    const stopMiddleClick = listenForMiddleClick(
      latestRead.current().view,
      handleFnDictationKeyEvent,
    );
    return () => {
      stopMiddleClick();
      targets.delete(id);
      detachIfIdle();
    };
  }, [active, idRef]);
}
