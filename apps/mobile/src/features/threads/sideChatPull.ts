// microcode: fork-owned. The pull-past-the-end gesture that starts a side chat, as pure state so
// it can be tested without a scroll view. `useSideChatPullGesture` feeds it scroll events.

export const SIDE_CHAT_PULL_CONFIG = {
  /**
   * Content-offset points past the end. iOS rubber-bands the overscroll, so the finger travels
   * roughly twice this far on a phone-height list.
   */
  threshold: 96,
  /** Pulling back this far below the threshold disarms, so a finger resting on it does not flicker. */
  disarmHysteresis: 12,
} as const;

export type SideChatPullConfig = {
  readonly threshold: number;
  readonly disarmHysteresis: number;
};

export type SideChatPullState =
  | { readonly phase: "idle" }
  /** A drag that may still reach the end; it starts measuring there. */
  | { readonly phase: "dragging" }
  | {
      readonly phase: "pulling";
      readonly originOffset: number;
      readonly originContentLength: number;
      readonly pull: number;
      readonly armed: boolean;
    };

export interface SideChatPullSample {
  /** Whether the list is at its end, so any further offset is overscroll. */
  readonly atEnd: boolean;
  readonly offset: number;
  readonly contentLength: number;
}

export type SideChatPullEvent =
  | ({ readonly type: "begin"; readonly enabled: boolean } & SideChatPullSample)
  | ({ readonly type: "move" } & SideChatPullSample)
  | { readonly type: "end" }
  | { readonly type: "cancel" };

export type SideChatPullEffect = "arm" | "disarm" | "trigger" | null;

export const SIDE_CHAT_PULL_IDLE: SideChatPullState = { phase: "idle" };

function startPulling(sample: SideChatPullSample): SideChatPullState {
  return {
    phase: "pulling",
    originOffset: sample.offset,
    originContentLength: sample.contentLength,
    pull: 0,
    armed: false,
  };
}

export function reduceSideChatPull(
  state: SideChatPullState,
  event: SideChatPullEvent,
  config: SideChatPullConfig = SIDE_CHAT_PULL_CONFIG,
): { readonly state: SideChatPullState; readonly effect: SideChatPullEffect } {
  switch (event.type) {
    case "begin": {
      if (!event.enabled) return { state: SIDE_CHAT_PULL_IDLE, effect: null };
      return { state: event.atEnd ? startPulling(event) : { phase: "dragging" }, effect: null };
    }
    case "move": {
      if (state.phase === "idle") return { state, effect: null };
      if (state.phase === "dragging") {
        return { state: event.atEnd ? startPulling(event) : state, effect: null };
      }
      // Content that grows during the drag (a streaming reply) moves the end away from the finger.
      const growth = Math.max(0, event.contentLength - state.originContentLength);
      const pull = Math.max(0, event.offset - state.originOffset - growth);
      const armed = state.armed
        ? pull >= config.threshold - config.disarmHysteresis
        : pull >= config.threshold;
      const effect = armed === state.armed ? null : armed ? "arm" : "disarm";
      return { state: { ...state, pull, armed }, effect };
    }
    case "end":
      return {
        state: SIDE_CHAT_PULL_IDLE,
        effect: state.phase === "pulling" && state.armed ? "trigger" : null,
      };
    case "cancel":
      return { state: SIDE_CHAT_PULL_IDLE, effect: null };
  }
}

/** 0 at rest, 1 once the pull would start a side chat on release. */
export function sideChatPullProgress(
  state: SideChatPullState,
  config: SideChatPullConfig = SIDE_CHAT_PULL_CONFIG,
): number {
  if (state.phase !== "pulling") return 0;
  return state.armed ? 1 : Math.min(1, state.pull / config.threshold);
}
