import workletUrl from "../speech/pcmWorklet.ts?worker&url";
import { requestMicrophone } from "../speech/requestMicrophone";

/** Longer than the Fn chord guard; a press nobody releases or records leaves nothing open. */
const WARM_MS = 2_000;

type CaptureEngine = {
  readonly context: AudioContext;
  /** Settles once the capture worklet can be created. */
  readonly ready: Promise<void>;
  /** The microphone opened ahead; null when it could not be, so the recording asks itself. */
  readonly microphone: Promise<MediaStream | null>;
};

const stopTracks = (media: MediaStream | null) =>
  media?.getTracks().forEach((track) => track.stop());

const openEngine = (microphone: Promise<MediaStream | null>): CaptureEngine => {
  const context = new AudioContext();
  const ready = context.audioWorklet.addModule(workletUrl);
  // Awaited later, or never when the microphone fails first.
  void ready.catch(() => undefined);
  return { context, ready, microphone };
};

/** Never prompts: a press that may be a shortcut must not ask for the microphone. */
async function openGrantedMicrophone(
  getMicrophoneId: () => string | Promise<string>,
  signal: AbortSignal,
): Promise<MediaStream | null> {
  try {
    const { state } = await navigator.permissions.query({ name: "microphone" });
    if (state !== "granted" || signal.aborted) return null;
    const media = await requestMicrophone(await getMicrophoneId(), signal);
    if (!signal.aborted) return media;
    stopTracks(media);
    return null;
  } catch {
    return null;
  }
}

/** The audio engine and microphone a recording needs, opened when the key goes down. */
export function createWarmCapture(getMicrophoneId: () => string | Promise<string>) {
  let warm: {
    readonly engine: CaptureEngine;
    readonly opening: AbortController;
    readonly expiry: ReturnType<typeof setTimeout>;
  } | null = null;

  const release = (entry: typeof warm) => {
    if (!entry || warm !== entry) return;
    warm = null;
    clearTimeout(entry.expiry);
    entry.opening.abort();
    void entry.engine.context.close();
    void entry.engine.microphone.then(stopTracks);
  };

  return {
    /** Returns how to close it again; does nothing once a recording has taken it. */
    warm: (): (() => void) => {
      if (typeof AudioContext === "undefined") return () => {};
      if (!warm) {
        const opening = new AbortController();
        const engine = openEngine(openGrantedMicrophone(getMicrophoneId, opening.signal));
        const entry = { engine, opening, expiry: setTimeout(() => release(entry), WARM_MS) };
        warm = entry;
      }
      const entry = warm;
      return () => release(entry);
    },
    take: (): CaptureEngine => {
      if (!warm) return openEngine(Promise.resolve(null));
      const { engine, expiry } = warm;
      clearTimeout(expiry);
      warm = null;
      return engine;
    },
  };
}
