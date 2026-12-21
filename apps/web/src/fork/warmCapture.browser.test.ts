import { expect, it, vi } from "vite-plus/test";

import { stubGlobal } from "../../test/render";
import { createWarmCapture } from "./warmCapture";

function devices(permission: PermissionState) {
  const resources = new DisposableStack();
  const stop = vi.fn();
  resources.use(
    stubGlobal(
      "AudioContext",
      class {
        audioWorklet = { addModule: async () => {} };
        close = async () => {};
      },
    ),
  );
  resources.use(
    vi
      .spyOn(navigator.permissions, "query")
      .mockResolvedValue({ state: permission } as PermissionStatus),
  );
  const media = { getTracks: () => [{ stop }] } as unknown as MediaStream;
  const microphone = resources.use(
    vi.spyOn(navigator.mediaDevices, "getUserMedia").mockResolvedValue(media),
  );
  return { stop, media, microphone, [Symbol.dispose]: () => resources.dispose() };
}

it("hands the microphone opened on the press to the recording, whose release is then inert", async () => {
  using device = devices("granted");
  const capture = createWarmCapture(() => "");
  const release = capture.warm();
  await expect(capture.take().microphone).resolves.toBe(device.media);
  release();
  await Promise.resolve();
  expect(device.stop).not.toHaveBeenCalled();
});

it("closes the microphone when the press turns out to be a shortcut, even if it opens late", async () => {
  using device = devices("granted");
  const capture = createWarmCapture(() => "");
  capture.warm()();
  await vi.waitFor(() => expect(navigator.permissions.query).toHaveBeenCalled());
  const release = capture.warm();
  await vi.waitFor(() => expect(device.microphone).toHaveBeenCalled());
  release();
  await vi.waitFor(() => expect(device.stop).toHaveBeenCalled());
});

it("never prompts for the microphone before a recording asks", async () => {
  using device = devices("prompt");
  const capture = createWarmCapture(() => "");
  capture.warm();
  await expect(capture.take().microphone).resolves.toBeNull();
  expect(device.microphone).not.toHaveBeenCalled();
});
