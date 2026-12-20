import { describe, expect, it } from "vite-plus/test";

import {
  reduceSideChatPull,
  SIDE_CHAT_PULL_IDLE,
  sideChatPullProgress,
  type SideChatPullEffect,
  type SideChatPullEvent,
  type SideChatPullState,
} from "./sideChatPull";

const config = { threshold: 100, disarmHysteresis: 10 };

function run(events: ReadonlyArray<SideChatPullEvent>) {
  let state: SideChatPullState = SIDE_CHAT_PULL_IDLE;
  const effects: SideChatPullEffect[] = [];
  for (const event of events) {
    const next = reduceSideChatPull(state, event, config);
    state = next.state;
    if (next.effect) effects.push(next.effect);
  }
  return { state, effects };
}

const begin = (offset: number, atEnd = true, enabled = true): SideChatPullEvent => ({
  type: "begin",
  enabled,
  atEnd,
  offset,
  contentLength: 1000,
});
const move = (offset: number, contentLength = 1000, atEnd = true): SideChatPullEvent => ({
  type: "move",
  atEnd,
  offset,
  contentLength,
});

describe("side chat pull", () => {
  it("arms once past the threshold and starts a side chat on release", () => {
    const { effects, state } = run([begin(400), move(450), move(499), move(500), move(560)]);
    expect(effects).toEqual(["arm"]);
    expect(sideChatPullProgress(state, config)).toBe(1);
    expect(run([begin(400), move(500), { type: "end" }]).effects).toEqual(["arm", "trigger"]);
  });

  it("does nothing on release short of the threshold", () => {
    const { state } = run([begin(400), move(450)]);
    expect(sideChatPullProgress(state, config)).toBe(0.5);
    expect(run([begin(400), move(450), { type: "end" }]).effects).toEqual([]);
  });

  it("disarms only after backing off past the hysteresis", () => {
    expect(run([begin(0), move(100), move(92), move(89), { type: "end" }]).effects).toEqual([
      "arm",
      "disarm",
    ]);
    expect(run([begin(0), move(100), move(92), { type: "end" }]).effects).toEqual([
      "arm",
      "trigger",
    ]);
  });

  it("ignores drags while disabled and drags that never reach the end", () => {
    expect(run([begin(400, true, false), move(600), { type: "end" }]).effects).toEqual([]);
    expect(run([begin(0, false), move(300, 1000, false), { type: "end" }]).effects).toEqual([]);
  });

  it("starts measuring where a drag reaches the end", () => {
    const { effects } = run([begin(0, false), move(300), move(399), move(400), { type: "end" }]);
    expect(effects).toEqual(["arm", "trigger"]);
  });

  it("discounts content that grows during the pull", () => {
    // The finger moved 120pt, but the reply grew 50pt, so only 70pt is past the end.
    const { effects, state } = run([begin(400), move(520, 1050), { type: "end" }]);
    expect(effects).toEqual([]);
    expect(state).toEqual(SIDE_CHAT_PULL_IDLE);
  });

  it("never reports a negative pull when scrolling back into the content", () => {
    const { state } = run([begin(400), move(200)]);
    expect(sideChatPullProgress(state, config)).toBe(0);
  });

  it("cancels without starting a side chat", () => {
    expect(run([begin(0), move(150), { type: "cancel" }, { type: "end" }]).effects).toEqual([
      "arm",
    ]);
  });
});
