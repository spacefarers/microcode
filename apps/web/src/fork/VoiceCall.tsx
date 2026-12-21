// microcode: the composer's call button, and the bar that stays up while a call runs.
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { Link } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react";
import { MicIcon, MicOffIcon, PhoneIcon, PhoneOffIcon, XIcon } from "lucide-react";

import { VOICE_LEVEL_PILL_SURFACE } from "../components/chat/VoiceInputPill";
import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { Spinner } from "../components/ui/spinner";
import { cn } from "../lib/utils";
import { usePreparedConnection, useEnvironmentScope } from "../state/session";
import { textDirection } from "../textDirection";
import { useVoiceCall, voiceCall } from "./voiceCallSession";

export function VoiceCallButton(props: {
  readonly environmentId: EnvironmentId;
  /** Unset for a draft: the call then starts without a thread. */
  readonly threadId: ThreadId | undefined;
  readonly label: string;
}) {
  const gt = useGT();
  const { phase } = useVoiceCall();
  const prepared = Option.getOrNull(usePreparedConnection(props.environmentId));
  const canRead = useEnvironmentScope(props.environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  if (!canRead || !canOperate || !prepared?.descriptor?.capabilities.voiceCalls) return null;
  const label = phase === "idle" ? gt`Start a voice call` : gt`A call is in progress`;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={label}
          disabled={phase !== "idle"}
          onClick={() => void voiceCall.start(props)}
          className="shrink-0"
        />
      }
      label={label}
    >
      <PhoneIcon />
    </SharedTooltipTrigger>
  );
}

export function VoiceCallBar() {
  const gt = useGT();
  const m = useMessages();
  const { phase, target, muted, caption, failure } = useVoiceCall();
  if (phase === "idle" && !failure) return null;
  const problem = failure ? errorDisplayMessage(failure, m) : null;
  const status =
    problem ??
    (phase === "connecting"
      ? gt`Calling…`
      : phase === "ending"
        ? gt`Ending call…`
        : (caption?.text ?? gt`Listening`));
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(var(--workspace-topbar-height)+env(safe-area-inset-top)+0.5rem)] z-100 flex justify-center px-4">
      <section
        aria-label={gt`Voice call`}
        className={cn(
          VOICE_LEVEL_PILL_SURFACE,
          "pointer-events-auto flex w-120 max-w-full items-center gap-2 rounded-2xl p-2 ps-3 [-webkit-app-region:no-drag]",
        )}
      >
        {phase === "connecting" || phase === "ending" ? (
          <Spinner aria-hidden size="sm" tone="muted" />
        ) : null}
        <div className="min-w-0 flex-1">
          {target ? (
            target.threadId === undefined ? (
              <div className="truncate text-xs text-muted-foreground">{target.label}</div>
            ) : (
              <Link
                to="/$environmentId/$threadId"
                params={{ environmentId: target.environmentId, threadId: target.threadId }}
                className="block truncate text-xs text-muted-foreground hover:text-foreground"
                dir={textDirection(target.label)}
              >
                {target.label}
              </Link>
            )
          ) : null}
          {/* The newest words matter most, so a long caption is cut at its start. */}
          <div
            role={problem ? "alert" : undefined}
            className={cn(
              "flex max-h-10 flex-col justify-end overflow-hidden text-sm",
              problem ? "text-destructive" : caption?.speaker === "user" && "text-muted-foreground",
            )}
          >
            <span dir={textDirection(status)}>{status}</span>
          </div>
        </div>
        {failure ? (
          <Button
            type="button"
            size="icon-sm-pill"
            variant="ghost"
            aria-label={gt`Dismiss`}
            onClick={() => voiceCall.dismissFailure()}
          >
            <XIcon />
          </Button>
        ) : (
          <>
            <Button
              type="button"
              size="icon-sm-pill"
              variant="ghost"
              aria-label={muted ? gt`Unmute microphone` : gt`Mute microphone`}
              aria-pressed={muted}
              onClick={() => voiceCall.setMuted(!muted)}
            >
              {muted ? <MicOffIcon /> : <MicIcon />}
            </Button>
            <Button
              type="button"
              size="icon-sm-pill"
              variant="destructive"
              aria-label={gt`End call`}
              onClick={() => voiceCall.hangUp()}
            >
              <PhoneOffIcon />
            </Button>
          </>
        )}
      </section>
    </div>
  );
}
