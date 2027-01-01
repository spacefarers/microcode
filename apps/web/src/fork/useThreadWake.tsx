import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { snoozeWakeLabel } from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { shownThreadWake } from "@t3tools/shared/fork/threadWake";
import { part, plural, useGT, useMessages } from "gt-react";
import { AlarmClockIcon, AlarmClockOffIcon, EyeIcon } from "lucide-react";
import { useState } from "react";

import type { ThreadNowItem } from "../components/chat/ThreadNow";
import { InlineButton } from "../components/ui/button";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { useNowMinute } from "../hooks/useNowMinute";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";

/** The line that says what a sleeping agent waits for, and lets the user wake or stop it. */
export function useThreadWake(
  environmentId: EnvironmentId,
  thread: ScopedThreadRef | null,
): ThreadNowItem | null {
  const gt = useGT();
  const messages = useMessages();
  const now = `${useNowMinute()}:00.000Z`;
  const [busy, setBusy] = useState(false);
  const canOperate = useAtomValue(
    serverEnvironment.runScheduledTaskNow.permissionAtom(environmentId),
  );
  const tasks = useEnvironmentQuery(
    thread ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} }) : null,
    messages,
  );
  const runNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, { label: "wake now" });
  const remove = useAtomCommand(serverEnvironment.deleteScheduledTask, { label: "stop waiting" });

  const wake = thread ? shownThreadWake(tasks.data?.tasks ?? [], thread.threadId) : null;
  if (!wake) return null;
  const act = async (command: typeof runNow | typeof remove) => {
    setBusy(true);
    const result = await command({ environmentId, input: { id: wake.task.id } });
    setBusy(false);
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not update the wake`,
        description: thrownErrorMessage(squashAtomCommandFailure(result), messages),
      }),
    );
  };
  const time = snoozeWakeLabel(wake.task.nextRunAt ?? now, { now }, messages);
  const { checks } = wake;
  return {
    id: `wake:${wake.task.id}`,
    icon:
      wake.state === "watching" ? (
        <EyeIcon />
      ) : wake.state === "sleeping" || wake.state === "retrying" ? (
        <AlarmClockIcon />
      ) : (
        <AlarmClockOffIcon />
      ),
    title:
      wake.state === "watching"
        ? gt`${plural(
            { count: checks },
            {
              "=0": part`Watching, no change yet`,
              one: part`Watching, checked once, no change`,
              other: part`Watching, checked ${{ count: checks }} times, no change`,
            },
          )}`
        : wake.state === "sleeping"
          ? gt`Wakes in ${{ time }}`
          : wake.state === "retrying"
            ? gt`The last wake failed. Tries again in ${{ time }}`
            : wake.state === "paused"
              ? gt`Wake paused`
              : gt`The agent ended without a next wake`,
    description: wake.task.title,
    actions: (
      <>
        <InlineButton disabled={!canOperate || busy} onClick={() => void act(runNow)}>
          {gt`Wake now`}
        </InlineButton>
        <InlineButton disabled={!canOperate || busy} onClick={() => void act(remove)}>
          {wake.state === "lost" || wake.state === "paused"
            ? gt`Dismiss`
            : gt({ context: "verb, button" })`Stop`}
        </InlineButton>
      </>
    ),
  };
}
