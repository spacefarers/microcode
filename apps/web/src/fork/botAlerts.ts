import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import {
  type BotNotificationSettings,
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
} from "@t3tools/contracts";
import { isBotConversation } from "@t3tools/shared/fork/botHighlight";
import { isTeammate, isTeammatesThread } from "@t3tools/shared/fork/teammate";
import { botNotifyLevel } from "@t3tools/shared/fork/botPush";
import { openBotPage, openBotQuestion } from "@t3tools/shared/fork/threadBots";
import { Atom } from "effect/reactivity";
import { type Msg, msg } from "gt-react";

import type {
  ThreadNotificationKind,
  ThreadNotificationObservation,
} from "../components/ThreadNotificationCoordinator.logic";
import { serverEnvironment } from "../state/server";

type ObservedThread = ThreadNotificationObservation & {
  readonly thread: EnvironmentThreadShell;
  readonly status: ThreadListStatus;
};

/** Environments without the setting get its defaults, so only their bots alert. */
export const botNotificationSettingsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      (get(serverEnvironment.settingsValueAtom(environmentId)) ?? DEFAULT_SERVER_SETTINGS)
        .botNotifications,
  ),
);

const questionKey = (thread: EnvironmentThreadShell) => {
  const askedAt = openBotQuestion(thread);
  return askedAt === null ? null : `question:${askedAt}`;
};

const asksQuestion = ({ attention, thread }: ObservedThread) =>
  attention !== null && attention === questionKey(thread);

/** A bot's open question counts as needing attention, unless a request already blocks the thread. */
export function withBotQuestion<S extends ObservedThread>(state: S): S {
  const question = questionKey(state.thread);
  return question === null || state.attention !== null
    ? state
    : { ...state, attention: question, requestId: question, settled: false, completedAt: null };
}

/** Whether a thread may alert at all, by its environment's choice of who may reach the person. */
export function mayAlert(
  settings: BotNotificationSettings,
  state: ObservedThread,
  kind: ThreadNotificationKind,
  nowMs: number,
): boolean {
  const { group } = state.thread;
  if (isTeammatesThread(group)) return false;
  const bot = isBotConversation(group) ? group : null;
  if (bot && botNotifyLevel(settings, bot.id, nowMs) === "nothing") return false;
  // An open page shows its question itself. Once it is silenced, a question is about something new.
  const page = openBotPage(state.thread);
  if (asksQuestion(state) && page !== null && page.seenAt === undefined) return false;
  // The teammate's answers and questions alert by themselves (teammateAlerts.tsx).
  if (isTeammate(group) && asksQuestion(state)) return false;
  // A bot's reply waits as unread, whoever may notify.
  if (bot && kind === "completion") return false;
  if (settings.pushFrom === "all") return true;
  return (
    bot !== null && kind === "input" && state.status !== "failed" && state.status !== "limited"
  );
}

export const botQuestionTitle = (state: ObservedThread): string | Msg | null =>
  asksQuestion(state) && state.thread.group
    ? msg`${{ bot: state.thread.group.name }} has a question`
    : null;
