import type { SpeechStreamText } from "@t3tools/contracts/speech";
import type { AudioStreamBuffer } from "expo-audio";
import { expect, it, vi } from "vite-plus/test";

import { createLiveDictation } from "./liveDictation";

function setup() {
  let deliver: (buffer: AudioStreamBuffer) => void = () => undefined;
  const stream = {
    addListener: (_event: string, listener: typeof deliver) => {
      deliver = listener;
      return { remove: () => undefined };
    },
    start: async () => undefined,
    stop: () => undefined,
    release: () => undefined,
    startFileRecordingAsync: async () => ({ uri: "file:///take.wav" }),
    stopFileRecordingAsync: async () => ({ uri: "file:///take.wav" }),
  };
  const publish = vi.fn<(text: string) => void>();
  const dictation = createLiveDictation({ createStream: () => stream as never, publish });
  const speak = (value: number) =>
    deliver({
      data: new Float32Array([value]).buffer,
      sampleRate: 16_000,
      channels: 1,
      timestamp: 0,
    });
  return { dictation, publish, speak };
}
const options = { signal: new AbortController().signal };

it("sends speech from before the stream opened, shows words, and finishes after stop", async () => {
  const { dictation, publish, speak } = setup();
  const recorder = dictation.createRecorder();
  await recorder.prepareToRecordAsync();
  const opening = Promise.withResolvers<void>();
  const heard: number[] = [];
  let show: (text: SpeechStreamText) => void = () => undefined;
  const transcript = dictation.transcribe(async (onText) => {
    show = onText;
    await opening.promise;
    return { feed: (pcm) => heard.push(...pcm), finish: async () => heard.join(",") };
  }, options);
  recorder.record();
  speak(1);
  opening.resolve();
  await vi.waitFor(() => expect(heard).toEqual([1]));
  show({ committed: "hello ", tentative: "wor" });
  expect(publish).toHaveBeenLastCalledWith("hello wor");
  speak(2);
  await recorder.stop();
  await expect(transcript).resolves.toBe("1,2");
  expect(publish).toHaveBeenLastCalledWith("");
});

it("leaves the recorded file to the upload when the stream fails", async () => {
  const { dictation } = setup();
  const recorder = dictation.createRecorder();
  await recorder.prepareToRecordAsync();
  const transcript = dictation.transcribe(async () => {
    throw new Error("offline");
  }, options);
  recorder.record();
  await recorder.stop();
  await expect(transcript).resolves.toBeNull();
  expect(recorder.uri).toBe("file:///take.wav");
});
