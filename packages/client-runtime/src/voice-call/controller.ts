// microcode: one voice call at a time, on any client whose platform supplies WebRTC. Audio runs
// between the client and OpenAI; the environment only answers the offer and runs the call's tools.
// oxlint-disable effecttsgo/global-timers -- a call is driven by WebRTC callbacks, which own and clear these deadlines.
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";

import {
  messageFromError,
  translatableError,
  translatableMessage,
} from "../errors/translatable.ts";

const ICE_GATHERING_LIMIT_MS = 5_000;
const START_LIMIT_MS = 20_000;
/** OpenAI confirms a hang-up within a moment; the microphone is already off while we wait. */
const CLOSE_LIMIT_MS = 3_000;
const CAPTION_CHARS = 240;

const decodeEvent = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      type: Schema.String,
      delta: Schema.optionalKey(Schema.String),
      error: Schema.optionalKey(Schema.Struct({ message: Schema.optionalKey(Schema.String) })),
    }),
  ),
);

export interface VoiceCallTarget {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | undefined;
  readonly label: string;
}

export interface VoiceCallPlatform {
  readonly createPeer: () => RTCPeerConnection;
  readonly openMicrophone: (signal: AbortSignal) => Promise<{
    readonly stream: MediaStream;
    readonly release?: () => void;
    readonly connected?: () => void;
  }>;
  /** Plays the voice; the returned function silences it. */
  readonly play: (track: MediaStreamTrack) => () => void;
  readonly answer: (target: VoiceCallTarget, sdp: string, signal: AbortSignal) => Promise<string>;
}

export type VoiceCallState = {
  readonly phase: "idle" | "connecting" | "live" | "ending";
  readonly target: VoiceCallTarget | null;
  readonly muted: boolean;
  readonly caption: { readonly speaker: "user" | "voice"; readonly text: string } | null;
  readonly failure: ReturnType<typeof messageFromError> | null;
};

interface Call {
  readonly abort: AbortController;
  readonly cleanup: Array<() => void>;
  microphone?: Awaited<ReturnType<VoiceCallPlatform["openMicrophone"]>>;
  events?: RTCDataChannel;
  deadline?: ReturnType<typeof setTimeout>;
}

const IDLE: VoiceCallState = {
  phase: "idle",
  target: null,
  muted: false,
  caption: null,
  failure: null,
};

const gathered = (peer: RTCPeerConnection, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const settle = () => {
      if (peer.iceGatheringState !== "complete" && !signal.aborted) return;
      finish();
    };
    const finish = () => {
      clearTimeout(limit);
      peer.removeEventListener("icegatheringstatechange", settle);
      signal.removeEventListener("abort", settle);
      resolve();
    };
    // One slow network interface must not hold up the call; the candidates so far usually connect.
    const limit = setTimeout(finish, ICE_GATHERING_LIMIT_MS);
    peer.addEventListener("icegatheringstatechange", settle);
    signal.addEventListener("abort", settle);
    settle();
  });

export class VoiceCallController {
  private state = IDLE;
  private readonly listeners = new Set<() => void>();
  private readonly platform: VoiceCallPlatform;
  private call: Call | null = null;

  constructor(platform: VoiceCallPlatform) {
    this.platform = platform;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly getSnapshot = (): VoiceCallState => this.state;

  /** Must run inside a tap or click: browsers allow sound and the microphone prompt only then. */
  async start(target: VoiceCallTarget): Promise<void> {
    if (this.call) return;
    const abort = new AbortController();
    const { signal } = abort;
    const call: Call = { abort, cleanup: [] };
    this.call = call;
    this.publish({ ...IDLE, phase: "connecting", target });
    call.deadline = setTimeout(
      () => this.end(translatableError(msg("The call did not connect. Try again."))),
      START_LIMIT_MS,
    );
    // Each resource registers its own release, so an end at any point releases exactly what opened.
    const own = (release: () => void) => {
      if (signal.aborted) release();
      else call.cleanup.push(release);
      signal.throwIfAborted();
    };
    try {
      const microphone = await this.platform.openMicrophone(signal);
      own(() => {
        microphone.stream.getTracks().forEach((track) => track.stop());
        microphone.release?.();
      });
      call.microphone = microphone;
      this.applyMute();
      const peer = this.platform.createPeer();
      own(() => peer.close());
      peer.addEventListener("track", ({ track }) => {
        if (signal.aborted) return;
        call.cleanup.push(this.platform.play(track));
      });
      peer.addEventListener("connectionstatechange", () => {
        if (!signal.aborted && peer.connectionState === "failed")
          this.end(translatableError(msg("The call lost its connection.")));
      });
      for (const track of microphone.stream.getAudioTracks())
        peer.addTrack(track, microphone.stream);
      const events = peer.createDataChannel("oai-events");
      call.events = events;
      events.addEventListener("message", ({ data }) => {
        if (!signal.aborted) this.receive(data);
      });
      events.addEventListener("close", () => {
        if (!signal.aborted) this.end();
      });
      await peer.setLocalDescription(await peer.createOffer());
      await gathered(peer, signal);
      signal.throwIfAborted();
      const offer = peer.localDescription?.sdp;
      if (!offer) throw translatableError(msg("This device could not start a call."));
      const answer = await this.platform.answer(target, offer, signal);
      signal.throwIfAborted();
      await peer.setRemoteDescription({ type: "answer", sdp: answer });
    } catch (error) {
      if (this.call === call) this.end(error);
    }
  }

  hangUp(): void {
    const { call } = this;
    if (!call || this.state.phase === "ending") return;
    if (this.state.phase !== "live" || call.events?.readyState !== "open") return this.end();
    this.publish({ ...this.state, phase: "ending" });
    call.microphone?.stream.getTracks().forEach((track) => track.stop());
    call.deadline = setTimeout(() => this.end(), CLOSE_LIMIT_MS);
    try {
      call.events.send(JSON.stringify({ type: "session.close" }));
    } catch {
      this.end();
    }
  }

  setMuted(muted: boolean): void {
    if (!this.call) return;
    this.publish({ ...this.state, muted });
    this.applyMute();
  }

  dismissFailure(): void {
    if (!this.call) this.publish(IDLE);
  }

  private applyMute(): void {
    this.call?.microphone?.stream.getAudioTracks().forEach((track) => {
      track.enabled = !this.state.muted;
    });
  }

  private receive(data: unknown): void {
    const event = Option.getOrUndefined(decodeEvent(data));
    if (!event || !this.call) return;
    switch (event.type) {
      case "session.started":
        clearTimeout(this.call.deadline);
        this.call.microphone?.connected?.();
        this.publish({ ...this.state, phase: "live" });
        return;
      case "session.closed":
        this.end();
        return;
      case "error":
        // Once live, an error rejects one command and the call goes on.
        if (this.state.phase === "connecting")
          this.end(
            event.error?.message
              ? new Error(event.error.message)
              : translatableError(msg("The call could not start.")),
          );
        return;
      case "session.input_transcript.delta":
        this.appendCaption("user", event.delta ?? "");
        return;
      case "session.output_transcript.delta":
        this.appendCaption("voice", event.delta ?? "");
    }
  }

  private appendCaption(speaker: "user" | "voice", delta: string): void {
    const { caption } = this.state;
    const text = (caption?.speaker === speaker ? caption.text : "") + delta;
    this.publish({ ...this.state, caption: { speaker, text: text.slice(-CAPTION_CHARS) } });
  }

  private end(error?: unknown): void {
    const { call } = this;
    if (!call) return;
    this.call = null;
    clearTimeout(call.deadline);
    call.abort.abort();
    for (const release of [...call.cleanup].reverse()) release();
    this.publish(
      error === undefined
        ? IDLE
        : { ...IDLE, target: this.state.target, failure: callFailure(error) },
    );
  }

  private publish(state: VoiceCallState): void {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}

const callFailure = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  "name" in error &&
  (error.name === "NotAllowedError" || error.name === "SecurityError")
    ? translatableMessage(msg("Allow microphone access to start a call."))
    : error instanceof Error
      ? messageFromError(error)
      : translatableMessage(msg("The call could not start."));
