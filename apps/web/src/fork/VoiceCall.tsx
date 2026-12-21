// microcode: the header's call action, and the bar that stays up while a call runs.
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
} from "@t3tools/contracts";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { useRouter } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react";
import { EllipsisIcon, MicIcon, MicOffIcon, PhoneIcon, PhoneOffIcon, XIcon } from "lucide-react";

import { readIssueListPreferences } from "../components/issue/issueListPreferences";
import { readPullRequestListPreferences } from "../components/pullRequest/pullRequestListPreferences";
import { useNavigateToMainApp } from "../components/sidebar/mainAppLocation";
import { VOICE_LEVEL_PILL_SURFACE } from "../components/chat/VoiceInputPill";
import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { Spinner } from "../components/ui/spinner";
import { cn } from "../lib/utils";
import { usePreparedConnection, useEnvironmentScope } from "../state/session";
import { textDirection } from "../textDirection";
import { resolveThreadRouteRef } from "../threadRoutes";
import { useVoiceCall, useVoiceCallBusy, voiceCall } from "./voiceCallSession";

export function VoiceCallMenu(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const busy = useVoiceCallBusy();
  const router = useRouter();
  const showThreads = useNavigateToMainApp();
  const prepared = Option.getOrNull(usePreparedConnection(props.environmentId));
  const canRead = useEnvironmentScope(props.environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  if (!canRead || !canOperate || !prepared?.descriptor?.capabilities.voiceCalls) return null;
  const start = () =>
    void voiceCall.start({
      environmentId: props.environmentId,
      currentThread: () => {
        const ref = resolveThreadRouteRef(router.state.matches.at(-1)?.params ?? {});
        return ref?.environmentId === props.environmentId ? ref.threadId : null;
      },
      openThread: (threadId) =>
        router.navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: props.environmentId, threadId },
        }),
      switchView: (view) => {
        switch (view) {
          case "threads":
            return showThreads();
          case "pullRequests":
            return router.navigate({
              to: "/pull-requests",
              search: readPullRequestListPreferences(),
            });
          case "issues":
            return router.navigate({ to: "/issues", search: readIssueListPreferences() });
          case "usage":
            return router.navigate({ to: "/usage" });
          case "settings":
            return router.navigate({ to: "/settings" });
          case "voiceSettings":
            return router.navigate({ to: "/settings/voice" });
          case "scheduledTasks":
            return router.navigate({ to: "/settings/scheduled-tasks" });
        }
      },
    });
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            className="shrink-0"
            aria-label={gt`More thread actions`}
          />
        }
      >
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={start} disabled={busy}>
          <PhoneIcon />
          {busy ? gt`A call is in progress` : gt`Start a voice call`}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

export function VoiceCallBar() {
  const gt = useGT();
  const m = useMessages();
  const { phase, muted, caption, failure } = useVoiceCall();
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
