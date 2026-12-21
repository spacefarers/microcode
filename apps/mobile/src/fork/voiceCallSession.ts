import { VoiceCallController, type VoiceCallTarget } from "@t3tools/client-runtime/voice-call";
import { startEnvironmentVoiceCall } from "@t3tools/client-runtime/voice-input";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { translatableError } from "@t3tools/client-runtime/errors";
import * as Option from "effect/Option";
import { msg } from "gt-react-native";
import { useSyncExternalStore } from "react";

import { runSpeech } from "../features/voice-input/voiceDestination";
import {
  acquireAudioSession,
  activateAudioSession,
  releaseAudioSession,
} from "../lib/audioSession";
import { appAtomRegistry } from "../state/atom-registry";
import { environmentSession } from "../state/session";

type WebRtc = typeof import("react-native-webrtc");
type AudioSessionToken = ReturnType<typeof acquireAudioSession>;

let webRtc: WebRtc | undefined;

/** Speaker unless headphones are connected, and still running while the phone is locked. */
const routeAudio = (token: AudioSessionToken) =>
  activateAudioSession(token, { backgroundPlayback: true });

function connectionOf({ environmentId }: VoiceCallTarget): PreparedConnection {
  const connection = Option.getOrNull(
    appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
  );
  if (!connection) throw translatableError(msg("Reconnect to this environment to start a call."));
  return connection;
}

// The library mirrors the browser's WebRTC API with types of its own.
export const voiceCall = new VoiceCallController({
  openMicrophone: async (signal) => {
    webRtc ??= await import("react-native-webrtc");
    signal.throwIfAborted();
    const token = acquireAudioSession("recording", () => voiceCall.hangUp());
    const release = () => void releaseAudioSession(token).catch(() => undefined);
    try {
      await routeAudio(token);
      signal.throwIfAborted();
      const stream = await webRtc.mediaDevices.getUserMedia({ audio: true });
      return {
        stream: stream as unknown as MediaStream,
        // WebRTC switches to the earpiece when the peer connects.
        connected: () => void routeAudio(token).catch(() => undefined),
        release: () => {
          stream.release();
          release();
        },
      };
    } catch (error) {
      release();
      throw error;
    }
  },
  createPeer: () => new webRtc!.RTCPeerConnection() as unknown as RTCPeerConnection,
  // WebRTC plays a remote track by itself here.
  play: () => () => undefined,
  answer: async (target, sdp, signal) =>
    (
      await runSpeech(
        startEnvironmentVoiceCall(connectionOf(target), {
          sdp,
          navigation: true,
        }),
        signal,
      )
    ).sdp,
});

export const useVoiceCall = () =>
  useSyncExternalStore(voiceCall.subscribe, voiceCall.getSnapshot, voiceCall.getSnapshot);

export const useVoiceCallBusy = () =>
  useSyncExternalStore(voiceCall.subscribe, voiceCall.isBusy, voiceCall.isBusy);
