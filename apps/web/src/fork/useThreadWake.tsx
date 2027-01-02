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
import {
  BellOffIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  ClockIcon,
  EyeIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useState } from "react";

import type { ThreadNowItem } from "../components/chat/ThreadNow";
import { useThreadNowDisclosure } from "../components/chat/ThreadNow";
import { InlineButton } from "../components/ui/button";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { useNowMinute } from "../hooks/useNowMinute";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";

function WakeLineButton(props: { readonly label: string }) {
  const { open, setOpen, panelId } = useThreadNowDisclosure();
  return (
    <button
      type="button"
      className="inline-flex max-w-full items-center gap-1 align-bottom text-left text-foreground"
      aria-expanded={open}
      aria-controls={panelId}
      onClick={() => setOpen(!open)}
    >
      <span className="truncate">{props.label}</span>
      <ChevronDownIcon
        aria-hidden
        className="size-3 shrink-0 text-muted-foreground"
        style={{ transform: open ? "rotate(180deg)" : undefined }}
      />
    </button>
  );
}

function WakeLineDetails(props: { readonly status: string; readonly note: string }) {
  const { open, panelId } = useThreadNowDisclosure();
  if (!open) return null;
  return (
    <div
      id={panelId}
      className="ms-2 mb-2 border-s border-border ps-3 text-xs leading-relaxed text-muted-foreground"
    >
      <p>{props.status}</p>
      {props.note ? (
        <p className="mt-1 whitespace-pre-wrap wrap-break-word text-foreground/80">{props.note}</p>
      ) : null}
    </div>
  );
}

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
          { count: checks },
          {
            "=0": part`Watching. Wakes within ${{ time }}.`,
            one: part`Watching, checked once. Wakes within ${{ time }}.`,
            other: part`Watching, checked ${{ count: checks }} times. Wakes within ${{ time }}.`,
          },
        )}`
      : wake.state === "sleeping"
        ? gt`Wakes in ${{ time }}.`
        : wake.state === "retrying"
          ? gt`The last wake failed. Tries again in ${{ time }}.`
          : wake.state === "paused"
            ? gt`This wake is paused.`
            : gt`The agent ended without a next wake.`;
  return {
    id: `wake:${wake.task.id}`,
    icon:
      wake.state === "watching" ? (
        <EyeIcon />
      ) : wake.state === "sleeping" ? (
        <ClockIcon />
      ) : wake.state === "retrying" ? (
        <RefreshCwIcon />
      ) : wake.state === "paused" ? (
        <BellOffIcon />
      ) : (
        <CircleAlertIcon />
      ),
    title: <WakeLineButton label={label} />,
    details: <WakeLineDetails status={status} note={wake.note} />,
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
