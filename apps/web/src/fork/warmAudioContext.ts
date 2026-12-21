import workletUrl from "../speech/pcmWorklet.ts?worker&url";

/** Longer than the Fn chord guard; a press that turns out to be a chord leaves nothing open. */
const WARM_MS = 2_000;

type CaptureEngine = {
  readonly context: AudioContext;
  /** Settles once the capture worklet can be created. */
  readonly ready: Promise<void>;
};

const open = (): CaptureEngine => {
  const context = new AudioContext();
  const ready = context.audioWorklet.addModule(workletUrl);
  // Awaited later, or never when the microphone fails first.
  void ready.catch(() => undefined);
  return { context, ready };
};

/** The audio engine a recording needs, opened ahead of the microphone so neither waits. */
export function createWarmAudioContext() {
  let warm: (CaptureEngine & { readonly expiry: ReturnType<typeof setTimeout> }) | null = null;
  return {
    warm: () => {
      if (warm || typeof AudioContext === "undefined") return;
      const engine = open();
      const expiry = setTimeout(() => {
        warm = null;
        void engine.context.close();
      }, WARM_MS);
      warm = { ...engine, expiry };
    },
    take: (): CaptureEngine => {
      if (!warm) return open();
      const engine = warm;
      clearTimeout(engine.expiry);
      warm = null;
      return engine;
    },
  };
}
