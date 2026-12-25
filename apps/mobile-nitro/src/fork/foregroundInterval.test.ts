import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createForegroundInterval, type ForegroundAppStateSource } from "./foregroundTimers.ts";

function fakeAppState(initial = "active") {
  let current = initial;
  const listeners = new Set<(next: string) => void>();
  const source: ForegroundAppStateSource = {
    currentState: () => current,
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    source,
    get listenerCount() {
      return listeners.size;
    },
    emit(next: string) {
      current = next;
      for (const listener of listeners) listener(next);
    },
  };
}

describe("createForegroundInterval (mobile-nitro)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("pauses in background and catches up on return to active", () => {
    const appState = fakeAppState("active");
    const startForegroundInterval = createForegroundInterval(appState.source);
    const callback = vi.fn();
    const stop = startForegroundInterval(callback, 1_000, { refreshOnResume: true });

    vi.advanceTimersByTime(1_000);
    expect(callback).toHaveBeenCalledTimes(1);

    appState.emit("background");
    vi.advanceTimersByTime(5_000);
    expect(callback).toHaveBeenCalledTimes(1);

    appState.emit("inactive");
    vi.advanceTimersByTime(5_000);
    expect(callback).toHaveBeenCalledTimes(1);

    appState.emit("active");
    expect(callback).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1_000);
    expect(callback).toHaveBeenCalledTimes(3);

    stop();
    expect(appState.listenerCount).toBe(0);
  });
});
