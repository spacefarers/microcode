export interface ForegroundIntervalOptions {
  /** Calls the callback once when returning from the background to active. */
  readonly refreshOnResume?: boolean;
}

export interface ForegroundAppStateSource {
  readonly currentState: () => string;
  readonly onChange: (listener: (state: string) => void) => () => void;
}

/**
 * Builds AppState-aware foreground interval and timeout helpers for a given state source.
 * Ignores transient `inactive` transitions while running and stays paused through
 * app-switcher peeks after a background transition.
 */
export function createForegroundTimers(source: ForegroundAppStateSource) {
  const startForegroundInterval = (
    callback: () => void,
    intervalMs: number,
    options?: ForegroundIntervalOptions,
  ): (() => void) => {
    let timer: ReturnType<typeof setInterval> | null = null;
    let backgrounded = source.currentState() === "background";

    const start = () => {
      if (timer !== null) return;
      timer = setInterval(callback, intervalMs);
    };
    const stop = () => {
      if (timer === null) return;
      clearInterval(timer);
      timer = null;
    };

    if (!backgrounded) start();

    const unsubscribe = source.onChange((state) => {
      if (state === "background") {
        backgrounded = true;
        stop();
        return;
      }
      if (state !== "active") return;
      start();
      if (backgrounded) {
        backgrounded = false;
        if (options?.refreshOnResume) callback();
      }
    });

    return () => {
      stop();
      unsubscribe();
    };
  };

  const startForegroundTimeout = (callback: () => void, delayMs: number): (() => void) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let fired = false;
    let backgrounded = source.currentState() === "background";

    const clear = () => {
      if (timer === null) return;
      clearTimeout(timer);
      timer = null;
    };
    const fire = () => {
      if (fired) return;
      fired = true;
      clear();
      callback();
    };

    if (!backgrounded) {
      timer = setTimeout(fire, delayMs);
    }

    const unsubscribe = source.onChange((state) => {
      if (fired) return;
      if (state === "background") {
        backgrounded = true;
        clear();
        return;
      }
      if (state === "active" && backgrounded) {
        backgrounded = false;
        fire();
      }
    });

    return () => {
      fired = true;
      clear();
      unsubscribe();
    };
  };

  return { startForegroundInterval, startForegroundTimeout };
}
