// microcode: fork-owned. Pulling the chat up past its end starts a side chat, like Claude's app.
import type { LegendListRef } from "@legendapp/list/react-native";
import * as Haptics from "expo-haptics";
import { useRef, useState, type RefObject } from "react";
import { Platform, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import { useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";

import {
  reduceSideChatPull,
  SIDE_CHAT_PULL_IDLE,
  sideChatPullProgress,
  type SideChatPullEvent,
  type SideChatPullState,
} from "./sideChatPull";

type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;

/** Called from the feed's own scroll handlers, so the list keeps one set of native callbacks. */
export interface SideChatPullScrollHandlers {
  readonly onScrollBeginDrag: (event: ScrollEvent) => void;
  readonly onScroll: (event: ScrollEvent) => void;
  readonly onScrollEndDrag: () => void;
}

export interface SideChatPullGesture {
  readonly scrollHandlers: SideChatPullScrollHandlers;
  /** 0..1 toward arming; held at 1 while the side chat starts. */
  readonly progress: SharedValue<number>;
  readonly armed: boolean;
  readonly starting: boolean;
}

const SETTLE_DURATION_MS = 160;

/**
 * Arms with a haptic once the pull passes the threshold and starts the side chat on release.
 * iOS only: Android clamps overscroll, so the offset never passes the end. Off while the keyboard
 * is up, where dragging the feed dismisses it instead.
 */
export function useSideChatPullGesture(input: {
  readonly listRef: RefObject<LegendListRef | null>;
  /** Null turns the gesture off. Resolves once the side chat has opened or failed. */
  readonly onTrigger: (() => Promise<unknown>) | null;
}): SideChatPullGesture {
  const stateRef = useRef<SideChatPullState>(SIDE_CHAT_PULL_IDLE);
  const startingRef = useRef(false);
  const progress = useSharedValue(0);
  const [armed, setArmed] = useState(false);
  const [starting, setStarting] = useState(false);

  const trigger = () => {
    const onTrigger = input.onTrigger;
    if (onTrigger === null || startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    progress.set(1);
    void onTrigger()
      .catch(() => undefined)
      .finally(() => {
        startingRef.current = false;
        setStarting(false);
        progress.set(withTiming(0, { duration: SETTLE_DURATION_MS }));
      });
  };

  const dispatch = (event: SideChatPullEvent) => {
    const previous = stateRef.current;
    if (previous.phase === "idle" && event.type !== "begin") return;
    const next = reduceSideChatPull(previous, event);
    stateRef.current = next.state;
    if (next.effect === "arm") {
      setArmed(true);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } else if (next.effect === "disarm") {
      setArmed(false);
    } else if (next.effect === "trigger") {
      setArmed(false);
      trigger();
      return;
    }
    if (startingRef.current) return;
    if (next.state.phase === "idle") {
      if (previous.phase === "pulling") {
        setArmed(false);
        progress.set(withTiming(0, { duration: SETTLE_DURATION_MS }));
      }
      return;
    }
    progress.set(sideChatPullProgress(next.state));
  };

  const sample = (event: ScrollEvent) => {
    const list = input.listRef.current?.getState();
    return {
      atEnd: list?.isAtEnd === true,
      offset: event.nativeEvent.contentOffset.y,
      contentLength: list?.contentLength ?? event.nativeEvent.contentSize.height,
    };
  };

  return {
    scrollHandlers: {
      onScrollBeginDrag: (event) =>
        dispatch({
          type: "begin",
          enabled:
            Platform.OS === "ios" &&
            input.onTrigger !== null &&
            !startingRef.current &&
            !KeyboardController.isVisible(),
          ...sample(event),
        }),
      onScroll: (event) => {
        if (stateRef.current.phase !== "idle") dispatch({ type: "move", ...sample(event) });
      },
      onScrollEndDrag: () => dispatch({ type: "end" }),
    },
    progress,
    armed,
    starting,
  };
}
