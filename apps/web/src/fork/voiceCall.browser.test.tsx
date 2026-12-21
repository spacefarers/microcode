import { VoiceCallController } from "@t3tools/client-runtime/voice-call";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

const target = {
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("thread"),
  label: "Router retries",
};

/** The far end is a second real peer in this page, answering as OpenAI would. */
function setup(answered: (sdp: string) => Promise<void> = async () => undefined) {
  const remote = new RTCPeerConnection();
  const channel = Promise.withResolvers<RTCDataChannel>();
  remote.addEventListener("datachannel", (event) => channel.resolve(event.channel));
  const audio = new AudioContext();
  const microphone = audio.createMediaStreamDestination().stream;
  const silence = vi.fn();
  const play = vi.fn(() => silence);
  const releaseAudio = vi.fn();
  const call = new VoiceCallController({
    createPeer: () => new RTCPeerConnection(),
    openMicrophone: async () => ({ stream: microphone, release: releaseAudio }),
    play,
    answer: async (_target, sdp) => {
      await answered(sdp);
      await remote.setRemoteDescription({ type: "offer", sdp });
      remote.addTrack(
        audio.createMediaStreamDestination().stream.getAudioTracks()[0]!,
        new MediaStream(),
      );
      await remote.setLocalDescription(await remote.createAnswer());
      await vi.waitFor(() => expect(remote.iceGatheringState).toBe("complete"));
      return remote.localDescription!.sdp;
    },
  });
  return { call, channel: channel.promise, microphone, play, silence, releaseAudio };
}

it("connects, shows both sides' words, mutes, and hangs up only once OpenAI confirms", async () => {
  const { call, channel, microphone, play, silence, releaseAudio } = setup();
  await call.start(target);
  const openAi = await channel;
  const commands: string[] = [];
  openAi.addEventListener("message", ({ data }) => commands.push(JSON.parse(data).type));
  const emit = (event: unknown) => openAi.send(JSON.stringify(event));

  emit({ type: "session.started" });
  await vi.waitFor(() => expect(call.getSnapshot().phase).toBe("live"));
  expect(play).toHaveBeenCalledOnce();
  emit({ type: "session.input_transcript.delta", delta: "what is " });
  emit({ type: "session.input_transcript.delta", delta: "it doing" });
  await vi.waitFor(() =>
    expect(call.getSnapshot().caption).toEqual({ speaker: "user", text: "what is it doing" }),
  );
  emit({ type: "session.output_transcript.delta", delta: "Running tests." });
  await vi.waitFor(() =>
    expect(call.getSnapshot().caption).toEqual({ speaker: "voice", text: "Running tests." }),
  );

  const [track] = microphone.getAudioTracks();
  call.setMuted(true);
  expect(track!.enabled).toBe(false);
  call.setMuted(false);
  expect(track!.enabled).toBe(true);

  call.hangUp();
  expect(track!.readyState).toBe("ended");
  await vi.waitFor(() => expect(commands).toEqual(["session.close"]));
  expect(call.getSnapshot().phase).toBe("ending");
  emit({ type: "session.closed" });
  await vi.waitFor(() => expect(call.getSnapshot().phase).toBe("idle"));
  expect(silence).toHaveBeenCalledOnce();
  expect(releaseAudio).toHaveBeenCalledOnce();
});

it("releases the microphone and says why when the environment refuses the call", async () => {
  const { call, microphone, releaseAudio } = setup(async () => {
    throw new Error("Add your OpenAI API key in Settings → Voice.");
  });
  await call.start(target);
  expect(call.getSnapshot()).toMatchObject({
    phase: "idle",
    target,
    failure: { message: "Add your OpenAI API key in Settings → Voice." },
  });
  expect(microphone.getAudioTracks()[0]!.readyState).toBe("ended");
  expect(releaseAudio).toHaveBeenCalledOnce();
  call.dismissFailure();
  expect(call.getSnapshot().failure).toBeNull();
});

it("never opens a call that was hung up while it was connecting", async () => {
  const asked = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<void>();
  const { call, microphone, play } = setup(async () => {
    asked.resolve();
    await reply.promise;
  });
  const starting = call.start(target);
  await asked.promise;
  call.hangUp();
  expect(call.getSnapshot()).toMatchObject({ phase: "idle", failure: null });
  expect(microphone.getAudioTracks()[0]!.readyState).toBe("ended");
  reply.resolve();
  await starting;
  expect(call.getSnapshot()).toMatchObject({ phase: "idle", failure: null });
  expect(play).not.toHaveBeenCalled();
});
