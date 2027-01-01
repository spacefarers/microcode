// microcode: dictation with an OpenAI key streams while the person speaks, so words show live and
// stopping waits only for the last ones. The recording is kept until then: if the live connection
// fails, it goes through the ordinary upload instead of being lost.
import type {
  type CloudSpeechError,
  type CloudSpeechStreamProvider,
  type SpeechTranscriptionOptions,
} from "@t3tools/contracts/speech";
import type { ServerSettingsError } from "@t3tools/contracts/settings";
import {
  cloudSpeechLanguages,
  effectiveSpeechLanguage,
  encodeSpeechPcm16,
} from "@t3tools/shared/speech";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";

import * as CloudSpeech from "../speech/CloudSpeech.ts";
import { applySpeechAliases, speechRecognitionWords } from "../speech/customWords.ts";
import {
  decodeSpeechPcm,
  type SpeechInvalidAudioError,
  type SpeechStreamWire,
} from "../speech/SpeechService.ts";
import { upsampleSpeech } from "./upsampleSpeech.ts";

const LIVE_TRANSCRIPTION_URL = "wss://api.openai.com/v1/realtime?intent=transcription";
const LIVE_TRANSCRIPTION_MODEL = "gpt-live-transcribe";
const LIVE_SAMPLE_RATE = 24_000;
const FINAL_TRANSCRIPT_TIMEOUT = "8 seconds";

const TranscriptionEvent = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.String,
    delta: Schema.optionalKey(Schema.String),
    transcript: Schema.optionalKey(Schema.String),
  }),
);
const decodeEvent = Schema.decodeUnknownEffect(TranscriptionEvent);

type LiveSpeechError = CloudSpeechError | SpeechInvalidAudioError | ServerSettingsError;

interface LiveSpeechUpdate {
  readonly revision: number;
  readonly text: { readonly committed: string; readonly tentative: string } | null;
}

export interface LiveSpeechStream {
  readonly feed: (pcm: Uint8Array) => Effect.Effect<LiveSpeechUpdate, LiveSpeechError>;
  /** Waits for words not yet returned here, for a recording that has no more audio to answer. */
  readonly nextUpdate: Effect.Effect<LiveSpeechUpdate>;
  readonly finish: Effect.Effect<string, LiveSpeechError>;
}

export class LiveCloudSpeech extends Context.Service<
  LiveCloudSpeech,
  {
    readonly startStream: (
      provider: CloudSpeechStreamProvider,
      options: SpeechTranscriptionOptions,
      wire: SpeechStreamWire,
    ) => Effect.Effect<LiveSpeechStream, CloudSpeechError | ServerSettingsError, Scope.Scope>;
  }
>()("t3/fork/LiveCloudSpeech") {}

const sessionUpdate = (options: SpeechTranscriptionOptions) => {
  const language = effectiveSpeechLanguage(cloudSpeechLanguages, options.speechLanguage);
  const keywords = speechRecognitionWords(
    options.speechHints,
    options.speechCustomWords.map(({ term }) => term),
    CloudSpeech.isOpenAiKeyword,
  );
  return {
    type: "session.update",
    session: {
      type: "transcription",
      audio: {
        input: {
          format: { type: "audio/pcm", rate: LIVE_SAMPLE_RATE },
          transcription: {
            model: LIVE_TRANSCRIPTION_MODEL,
            delay: "low",
            ...(language === "auto" ? {} : { languages: [language] }),
            ...(keywords.length === 0 ? {} : { keywords }),
          },
          turn_detection: null,
        },
      },
    },
  };
};

export const layer = Layer.effect(
  LiveCloudSpeech,
  Effect.gen(function* () {
    const cloud = yield* CloudSpeech.CloudSpeech;
    const webSocketConstructor = yield* Socket.WebSocketConstructor;

    const connect = Effect.fn("LiveCloudSpeech.connect")(function* (
      key: string,
      options: SpeechTranscriptionOptions,
      onDelta: (delta: string) => void,
    ) {
      const socket = yield* Socket.makeWebSocket(LIVE_TRANSCRIPTION_URL, {
        openTimeout: "5 seconds",
        headers: { authorization: `Bearer ${key}` },
      }).pipe(Effect.provideService(Socket.WebSocketConstructor, webSocketConstructor));
      const writer = yield* socket.writer;
      const { pull } = yield* socket.reader;
      const transcript = yield* Deferred.make<string>();
      // Every way the connection ends leaves `transcript` unanswered, which `closed` reports.
      const closed = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        while (true) {
          for (const frame of yield* pull) {
            const event = yield* decodeEvent(frame);
            if (event.type === "conversation.item.input_audio_transcription.delta")
              onDelta(event.delta ?? "");
            else if (event.type === "conversation.item.input_audio_transcription.completed")
              yield* Deferred.succeed(transcript, event.transcript ?? "");
            else if (event.type === "error" || event.type.endsWith("transcription.failed")) {
              yield* Effect.logWarning("live cloud transcription was rejected", { event: frame });
              return;
            }
          }
        }
      }).pipe(
        Effect.ignore,
        Effect.ensuring(Deferred.succeed(closed, undefined)),
        Effect.forkScoped,
      );
      const send = (event: unknown) => writer.write(JSON.stringify(event));
      yield* send(sessionUpdate(options));
      return { send, transcript, closed };
    });

    const startStream = Effect.fn("LiveCloudSpeech.startStream")(function* (
      provider: CloudSpeechStreamProvider,
      options: SpeechTranscriptionOptions,
      wire: SpeechStreamWire,
    ) {
      const key = yield* cloud.apiKey(provider);
      let heard = "";
      let revision = 0;
      const words = yield* Queue.sliding<void>(1);
      const update = () => ({
        revision,
        text: wire.partialText
          ? { committed: applySpeechAliases(heard, options.speechCustomWords), tentative: "" }
          : null,
      });
      const live = yield* connect(key, options, (delta) => {
        heard += delta;
        revision += 1;
        Queue.offerUnsafe(words, undefined);
      }).pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("live cloud transcription is unavailable", { cause }),
        ),
        Effect.option,
        Effect.map(Option.getOrUndefined),
      );
      const recording: Uint8Array[] = [];
      const upsample = upsampleSpeech();
      const upload = Effect.suspend(() =>
        cloud.transcribe(provider, Buffer.concat(recording), options, undefined, "pcm16"),
      );
      const feed = Effect.fnUntraced(function* (bytes: Uint8Array) {
        const pcm = yield* Effect.try({
          try: () => decodeSpeechPcm(bytes, wire.audioEncoding),
          catch: (cause) => cause as SpeechInvalidAudioError,
        });
        recording.push(encodeSpeechPcm16(pcm));
        if (live)
          yield* live
            .send({
              type: "input_audio_buffer.append",
              audio: Buffer.from(encodeSpeechPcm16(upsample(pcm))).toString("base64"),
            })
            .pipe(Effect.timeout("2 seconds"), Effect.ignore);
        return update();
      });
      const finish = Effect.gen(function* () {
        if (recording.length === 0) return "";
        if (!live) return yield* upload;
        const transcript = yield* live.send({ type: "input_audio_buffer.commit" }).pipe(
          Effect.andThen(
            Effect.raceFirst(
              Deferred.await(live.transcript).pipe(Effect.asSome),
              Deferred.await(live.closed).pipe(Effect.as(Option.none<string>())),
            ),
          ),
          Effect.timeoutOrElse({
            duration: FINAL_TRANSCRIPT_TIMEOUT,
            orElse: () => Effect.succeed(Option.none<string>()),
          }),
          Effect.orElseSucceed(() => Option.none<string>()),
        );
        return Option.isSome(transcript)
          ? CloudSpeech.finishTranscript(transcript.value, options)
          : yield* upload;
      }).pipe(Effect.withSpan("LiveCloudSpeech.finish"));
      return { feed, finish, nextUpdate: Queue.take(words).pipe(Effect.map(update)) };
    });

    return LiveCloudSpeech.of({ startStream });
  }),
);
