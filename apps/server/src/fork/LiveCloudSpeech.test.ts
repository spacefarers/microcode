import type * as NodeNet from "node:net";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { it } from "@effect/vitest";
import { DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS } from "@t3tools/contracts/speech";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Socket from "effect/socket/Socket";
import { expect } from "vite-plus/test";
import * as NodeWS from "@effect/platform-node/NodeWS";

import * as SecretResolverLayer from "../secrets/SecretResolver.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as CloudSpeech from "../speech/CloudSpeech.ts";
import * as LiveCloudSpeech from "./LiveCloudSpeech.ts";
import { upsampleSpeech } from "./upsampleSpeech.ts";

type ClientEvent = { type: string; audio?: string; session?: unknown };

/** An OpenAI stand-in on loopback, with the batch upload answering "uploaded". */
const withOpenAi = Effect.fn("test.withOpenAi")(function* (
  reply: (event: ClientEvent, send: (event: unknown) => void, close: () => void) => void,
) {
  const received: ClientEvent[] = [];
  const uploads: Uint8Array[] = [];
  const server = yield* Effect.acquireRelease(
    Effect.promise(async () => {
      const listening = new NodeWS.WebSocketServer({ host: "127.0.0.1", port: 0 });
      await new Promise<void>((resolve) => listening.once("listening", () => resolve()));
      return listening;
    }),
    (listening) => Effect.sync(() => listening.close()),
  );
  server.on("connection", (socket) =>
    socket.on("message", (data) => {
      const event = JSON.parse(String(data)) as ClientEvent;
      received.push(event);
      reply(
        event,
        (answer) => socket.send(JSON.stringify(answer)),
        () => socket.terminate(),
      );
    }),
  );
  const local = Layer.effect(
    Socket.WebSocketConstructor,
    Effect.gen(function* () {
      const make = yield* Socket.WebSocketConstructor;
      return (_url, options) =>
        make(`ws://127.0.0.1:${(server.address() as NodeNet.AddressInfo).port}`, options);
    }),
  ).pipe(Layer.provide(NodeSocket.layerWebSocketConstructor));
  const upload: typeof fetch = async (_url, init) => {
    const form = init!.body as FormData;
    uploads.push(await (form.get("file") as Blob).bytes());
    return Response.json({ text: "uploaded" });
  };
  const cloud = CloudSpeech.layer.pipe(
    Layer.provide(SecretResolverLayer.layer),
    Layer.provide(
      ServerSettings.ServerSettingsService.layerTest({ cloudSpeechCredentials: { openai: "key" } }),
    ),
    Layer.provide(
      Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer, NodeCrypto.layerSecureRandom),
    ),
  );
  const service = yield* LiveCloudSpeech.LiveCloudSpeech.pipe(
    Effect.provide(LiveCloudSpeech.layer.pipe(Layer.provide(Layer.merge(local, cloud)))),
  );
  const stream = yield* service.startStream(
    "openai",
    {
      ...DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
      speechCustomWords: [{ term: "Microcode", aliases: ["micro code"] }],
      speechHints: ["<bad>"],
    },
    { audioEncoding: "pcm16", partialText: true },
  );
  return {
    stream: {
      feed: stream.feed,
      nextUpdate: stream.nextUpdate,
      finish: stream.finish.pipe(Effect.provideService(FetchHttpClient.Fetch, upload)),
    },
    received,
    uploads,
  };
});

const second = new Uint8Array(new Int16Array(16_000).fill(1000).buffer);
const TRANSCRIPTION = "conversation.item.input_audio_transcription";

it.live("shows words before the recording ends and finishes with OpenAI's transcript", () =>
  Effect.gen(function* () {
    const { stream, received, uploads } = yield* withOpenAi((event, send) => {
      if (event.type === "input_audio_buffer.append")
        send({ type: `${TRANSCRIPTION}.delta`, delta: "open micro code" });
      if (event.type === "input_audio_buffer.commit") {
        send({ type: `${TRANSCRIPTION}.delta`, delta: " now" });
        send({ type: `${TRANSCRIPTION}.completed`, transcript: "Open micro code now." });
      }
    });
    yield* stream.feed(second);
    // The words arrive on the live socket, so a later frame's answer carries them.
    const { text } = yield* stream
      .feed(second.subarray(0, 320))
      .pipe(Effect.repeat({ until: (update) => Boolean(update.text?.committed) }));
    expect(text?.committed).toContain("open Microcode");
    expect(yield* stream.finish).toBe("Open Microcode now.");
    const tail = yield* stream.nextUpdate.pipe(
      Effect.repeat({ until: (update) => Boolean(update.text?.committed.endsWith("now")) }),
    );
    expect(tail.revision).toBeGreaterThan(1);
    expect(uploads).toEqual([]);
    expect(received[0]?.session).toMatchObject({
      audio: { input: { transcription: { keywords: ["Microcode"] } } },
    });
    // One second at 24 kHz, 16-bit.
    expect(Buffer.from(received[1]!.audio!, "base64").byteLength).toBeGreaterThan(47_990);
  }).pipe(Effect.scoped),
);

it.live("uploads the whole recording when the live connection is lost", () =>
  Effect.gen(function* () {
    const { stream, uploads } = yield* withOpenAi((event, _send, close) => {
      if (event.type === "input_audio_buffer.append") close();
    });
    yield* stream.feed(second);
    yield* stream.feed(second);
    expect(yield* stream.finish).toBe("uploaded");
    expect(uploads.map((pcm) => pcm.byteLength)).toEqual([44 + second.byteLength * 2]);
  }).pipe(Effect.scoped),
);

it("resamples the same however the audio is split", () => {
  const pcm = Float32Array.from({ length: 1000 }, (_, index) => Math.sin(index / 7));
  const whole = upsampleSpeech()(pcm);
  const split = upsampleSpeech();
  const parts = [0, 1, 4, 333, 1000].flatMap((start, index, starts) =>
    index + 1 < starts.length ? [...split(pcm.subarray(start, starts[index + 1]))] : [],
  );
  expect(whole.length).toBe(1499);
  expect(parts).toHaveLength(whole.length);
  parts.forEach((value, index) => expect(value).toBeCloseTo(whole[index]!, 5));
  expect(whole[3]).toBeCloseTo(pcm[2]!, 5);
});
