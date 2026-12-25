import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createForegroundTimers, type ForegroundAppStateSource } from "./foregroundTimers";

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

describe("createForegroundTimers", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("pauses on background, ignores inactive peeks, and resumes with optional refresh", () => {
    const appState = fakeAppState("active");
    const { startForegroundInterval } = createForegroundTimers(appState.source);
    const callback = vi.fn();
    const stop = startForegroundInterval(callback, 1_000, { refreshOnResume: true });

    vi.advanceTimersByTime(1_000);
    expect(callback).toHaveBeenCalledTimes(1);

    // Control Center / app switcher while active does not pause or trigger an extra refresh.
    appState.emit("inactive");
    vi.advanceTimersByTime(1_000);
    expect(callback).toHaveBeenCalledTimes(2);
    appState.emit("active");
    expect(callback).toHaveBeenCalledTimes(2);

    // Backgrounding stops polling; peeking at the app switcher (inactive) keeps it stopped.
    appState.emit("background");
    vi.advanceTimersByTime(5_000);
    expect(callback).toHaveBeenCalledTimes(2);
    appState.emit("inactive");
    vi.advanceTimersByTime(5_000);
    expect(callback).toHaveBeenCalledTimes(2);

    // Returning to active refreshes once immediately and resumes the interval.
    appState.emit("active");
    expect(callback).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(1_000);
    expect(callback).toHaveBeenCalledTimes(4);

    stop();
    vi.advanceTimersByTime(5_000);
    expect(callback).toHaveBeenCalledTimes(4);
    expect(appState.listenerCount).toBe(0);
  });

  it("does not start while mounted in background", () => {
    const appState = fakeAppState("background");
    const { startForegroundInterval } = createForegroundTimers(appState.source);
    const callback = vi.fn();
    const stop = startForegroundInterval(callback, 1_000);

    vi.advanceTimersByTime(5_000);
    expect(callback).not.toHaveBeenCalled();

    appState.emit("active");
    expect(callback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    expect(callback).toHaveBeenCalledTimes(1);
    stop();
  });

  it("cancels timeouts in background and fires once on return to active", () => {
    const appState = fakeAppState("active");
    const { startForegroundTimeout } = createForegroundTimers(appState.source);
    const callback = vi.fn();
    const stop = startForegroundTimeout(callback, 1_000);

    vi.advanceTimersByTime(500);
    appState.emit("background");
    vi.advanceTimersByTime(5_000);
    expect(callback).not.toHaveBeenCalled();

    appState.emit("active");
    expect(callback).toHaveBeenCalledTimes(1);
    appState.emit("background");
    appState.emit("active");
    expect(callback).toHaveBeenCalledTimes(1);
    stop();
    expect(appState.listenerCount).toBe(0);
  });
});
