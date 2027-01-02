import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { snoozeWakeLabel } from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { shownThreadWake } from "@t3tools/shared/fork/threadWake";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../components/ui/Dialog";
import type { ThreadStatusLineModel } from "../features/threads/thread-context-divider";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";

/** What a sleeping agent waits for. Tapping it shows the agent's note and the way to stop it. */
export function useThreadWake(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  now: string,
): ThreadStatusLineModel | null {
  const gt = useGT();
  const messages = useMessages();
  const [busy, setBusy] = useState(false);
  const canOperate = useAtomValue(
    serverEnvironment.runScheduledTaskNow.permissionAtom(environmentId),
  );
  const tasks = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  );
  const runNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, "wake now");
  const remove = useAtomCommand(serverEnvironment.deleteScheduledTask, "stop waiting");

  const wake = shownThreadWake(tasks.data?.tasks ?? [], threadId);
  if (!wake) return null;
  const act = async (command: typeof runNow | typeof remove) => {
    setBusy(true);
    const result = await command({ environmentId, input: { id: wake.task.id } });
    setBusy(false);
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    Dialog.alert(
      gt`Could not update the wake`,
      errorDisplayMessage(squashAtomCommandFailure(result), messages) ?? gt`Try again.`,
    );
  };
  const { nextRunAt } = wake.task;
  const time = snoozeWakeLabel(nextRunAt ?? now, { now }, messages);
  const label =
    wake.state === "watching"
      ? wake.waitingFor || gt`Wakes in ${{ time }}`
      : wake.state === "sleeping"
        ? gt`Wakes in ${{ time }}`
        : wake.state === "retrying"
          ? gt`Retries in ${{ time }}`
          : wake.state === "paused"
            ? gt`Wake paused`
            : gt`No next wake`;
  const status =
    wake.state === "watching"
      ? gt`${plural(
          { count: wake.checks },
          {
            "=0": part`Watching. Wakes within ${{ time }}.`,
            one: part`Watching, checked once. Wakes within ${{ time }}.`,
            other: part`Watching, checked ${{ count: wake.checks }} times. Wakes within ${{ time }}.`,
          },
        )}`
      : wake.state === "sleeping"
        ? gt`Wakes in ${{ time }}.`
        : wake.state === "retrying"
          ? gt`The last wake failed. Tries again in ${{ time }}.`
          : wake.state === "paused"
            ? gt`This wake is paused.`
            : gt`The agent ended without a next wake.`;
  const stop = wake.state === "lost" || wake.state === "paused" ? gt`Dismiss` : gt`Stop waiting`;
  return {
    key: "wake",
    icon:
      wake.state === "watching"
        ? "eye"
        : wake.state === "retrying"
          ? "arrow.clockwise"
          : wake.state === "paused"
            ? "bell.slash"
            : wake.state === "lost"
              ? "exclamationmark.circle"
              : "clock",
    label,
    accessibilityLabel: wake.state === "watching" ? `${gt`Watching`}: ${label}. ${status}` : status,
    onOpen: () =>
      Dialog.alert(label, `${status}\n\n${wake.note}`, [
        { text: gt`Close`, style: "cancel" },
        ...(canOperate && !busy
          ? [{ text: stop, style: "destructive" as const, onPress: () => void act(remove) }]
          : []),
      ]),
    action: {
      label: gt`Wake now`,
      accessibilityLabel: gt`Wake now`,
      disabled: !canOperate || busy,
      onPress: () => void act(runNow),
    },
  };
}
