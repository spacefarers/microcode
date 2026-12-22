import { stopVoiceInput } from "../speech/voiceInputSession";
import { voiceCall } from "./voiceCallSession";

/** A closed Mac window keeps its page, but must not keep listening with nothing on screen. */
export function endVoiceWhenWindowCloses(): () => void {
  return (
    window.desktopBridge?.onHiddenByClose?.(() => {
      voiceCall.hangUp();
      stopVoiceInput();
    }) ?? (() => {})
  );
}
