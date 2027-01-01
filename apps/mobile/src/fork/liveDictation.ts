// microcode: dictation through a cloud provider that streams (OpenAI) sends the microphone's PCM
// while the person speaks. The same audio goes to a WAV file, so a failed stream still transcribes
// through the ordinary upload.
import type { AudioModule, AudioStreamBuffer, RecorderState, RecordingStatus } from "expo-audio";
import type { SpeechStreamText } from "@t3tools/contracts/speech";
import type { VoiceTranscriptionOptions } from "@t3tools/client-runtime/voice-input";
import * as Atom from "effect/reactivity/Atom";

import type { NativeVoiceRecorder } from "../features/voice-input/lazyVoiceRecorder";

const SAMPLE_RATE = 16_000;

/** What the stream has heard so far, for the composer to show. Empty when nothing is live. */
export const liveDictationTextAtom = Atom.make("").pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:fork:live-dictation-text"),
);

type NativeAudioStream = InstanceType<typeof AudioModule.AudioStream>;
export type LiveSpeechConnection = {
  readonly feed: (pcm: Float32Array) => void;
  readonly finish: () => Promise<string>;
};

const decibels = (pcm: Float32Array) => {
  let sum = 0;
  for (const sample of pcm) sum += sample * sample;
  return 10 * Math.log10(sum / Math.max(1, pcm.length) + 1e-10);
};

/** One microphone and one dictation at a time, so the recorder and its stream share this. */
export function createLiveDictation(input: {
  readonly createStream: () => NativeAudioStream;
  readonly publish: (text: string) => void;
}) {
  let pending: Float32Array[] = [];
  let connection: LiveSpeechConnection | null = null;
  let ended = Promise.withResolvers<void>();

  const createRecorder = (): NativeVoiceRecorder<RecordingStatus, RecorderState> => {
    const stream = input.createStream();
    let uri: string | null = null;
    let recording = false;
    let samples = 0;
    let metering = -160;
    const subscription = stream.addListener("audioStreamBuffer", ({ data }: AudioStreamBuffer) => {
      if (!recording) return;
      const pcm = new Float32Array(data);
      samples += pcm.length;
      metering = decibels(pcm);
      if (connection) connection.feed(pcm);
      else pending.push(pcm);
    });
    const halt = () => {
      recording = false;
      stream.stop();
      ended.resolve();
    };
    return {
      get uri() {
        return uri;
      },
      prepareToRecordAsync: async () => {
        halt();
        ended = Promise.withResolvers<void>();
        pending = [];
        connection = null;
        samples = 0;
        uri = null;
        await stream.start();
        ({ uri } = await stream.startFileRecordingAsync({ format: "wav" }));
      },
      record: () => {
        recording = true;
      },
      // Awaiting the file lets buffers already on their way from the audio thread arrive first.
      stop: async () => {
        try {
          if (recording) await stream.stopFileRecordingAsync();
        } finally {
          halt();
        }
      },
      getStatus: () => ({
        canRecord: true,
        fileSize: 0,
        mediaServicesDidReset: false,
        url: uri,
        isRecording: recording,
        durationMillis: (samples / SAMPLE_RATE) * 1_000,
        metering,
      }),
      addListener: () => ({ remove: () => undefined }),
      getAvailableInputs: () => [],
      setInput: () => undefined,
      release: () => {
        halt();
        subscription.remove();
        stream.release();
      },
    };
  };

  /** Resolves with the transcript, or null when the recording must be uploaded instead. */
  const transcribe = async (
    open: (onText: (text: SpeechStreamText) => void) => Promise<LiveSpeechConnection>,
    { signal }: VoiceTranscriptionOptions,
  ): Promise<string | null> => {
    const { promise: recorded } = ended;
    try {
      const opened = await open(({ committed, tentative }) => {
        if (!signal.aborted) input.publish(`${committed}${tentative}`.trim());
      });
      for (const pcm of pending) opened.feed(pcm);
      pending = [];
      connection = opened;
      await recorded;
      return await opened.finish();
    } catch {
      return null;
    } finally {
      connection = null;
      pending = [];
      input.publish("");
    }
  };

  return { createRecorder, transcribe };
}
