import { VoiceCallController, type VoiceCallTarget } from "@t3tools/client-runtime/voice-call";
import { startEnvironmentVoiceCall } from "@t3tools/client-runtime/voice-input";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { translatableError } from "@t3tools/client-runtime/errors";
import * as Option from "effect/Option";
import { msg } from "gt-react";
import { useSyncExternalStore } from "react";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { chooseRecordingMicrophone } from "../speech/browserMicrophones";
import { requestMicrophone } from "../speech/requestMicrophone";
import { runEnvironmentSpeech } from "../speech/runEnvironmentSpeech";
import { environmentSession } from "../state/session";

function connectionOf({ environmentId }: VoiceCallTarget): PreparedConnection {
  const connection = Option.getOrNull(
    appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
  );
  if (!connection) throw translatableError(msg("Reconnect to this environment to start a call."));
  return connection;
}

/** Outlives every view, so a call goes on while the person moves between threads. */
export const voiceCall = new VoiceCallController({
  createPeer: () => new RTCPeerConnection(),
  openMicrophone: async (signal) => ({
    stream: await requestMicrophone(await chooseRecordingMicrophone(), signal),
  }),
  play: (track) => {
    const audio = new Audio();
    audio.srcObject = new MediaStream([track]);
    void audio.play();
    return () => {
      audio.pause();
      audio.srcObject = null;
    };
  },
  answer: async (target, sdp, signal) =>
    (
      await runEnvironmentSpeech(
        startEnvironmentVoiceCall(connectionOf(target), {
          sdp,
          navigation: true,
        }),
        { signal },
      )
    ).sdp,
});

export const useVoiceCall = () =>
  useSyncExternalStore(voiceCall.subscribe, voiceCall.getSnapshot, voiceCall.getSnapshot);

export const useVoiceCallBusy = () =>
  useSyncExternalStore(voiceCall.subscribe, voiceCall.isBusy, voiceCall.isBusy);
