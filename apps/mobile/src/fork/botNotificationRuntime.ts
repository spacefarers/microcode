import { requireOptionalNativeModule } from "expo";
import * as Notifications from "expo-notifications";
import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import { isBotThread, openBotPage, openBotQuestion } from "@t3tools/shared/fork/threadBots";
import { Atom } from "effect/reactivity";
import { getMessages, msg, useLocale } from "gt-react-native";
import { useEffect, useRef } from "react";
import { AppState, Platform } from "react-native";

import { environmentCatalog } from "../connection/catalog";
import { requestThreadMessageJump } from "../features/threads/threadMessageJump";
import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "../state/atom-registry";
import { environmentShell } from "../state/shell";
import { environmentThreadShells, unconfirmedEnvironmentAtom } from "../state/threads";
import {
  appendComposerDraftText,
  getComposerDraftSnapshot,
  waitForComposerDraftsLoaded,
} from "../state/use-composer-drafts";
import {
  botNotificationCategories,
  botPushData,
  unsentReplyText,
  waitsForAnswer,
} from "./botNotifications";

const native =
  Platform.OS === "ios"
    ? requireOptionalNativeModule<{ setText(text: Record<string, string>): void }>(
        "MicrocodeBotNotifications",
      )
    : null;

/** Whether the client's rows are the server's current ones, not a cache or a socket left asleep. */
const rowsCurrent = (get: <A>(atom: Atom.Atom<A>) => A, environmentId: EnvironmentId) =>
  get(environmentShell.stateValueAtom(environmentId)).status === "live" &&
  !get(unconfirmedEnvironmentAtom(environmentId));

/** Whether the server may still have a notification out for this bot. */
const asks = (thread: EnvironmentThreadShell) =>
  openBotQuestion(thread) !== null ||
  openBotPage(thread) !== null ||
  thread.hasPendingUserInput ||
  thread.hasPendingApprovals;

/** Changes when a question opens or closes, and when an environment's rows become current. */
const openAsksKeyAtom = Atom.make((get) =>
  [
    ...enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom)).filter((id) =>
      rowsCurrent(get, id),
    ),
    ...get(environmentThreadShells.liveNavigationThreadShellsAtom).flatMap((thread) =>
      isBotThread(thread) && asks(thread) ? [scopedThreadKey(thread.environmentId, thread.id)] : [],
    ),
  ].join("\n"),
).pipe(Atom.withLabel("mobile:fork:open-bot-asks"));

/** Clears bots' notifications whose question was answered elsewhere, on the web or by the bot. */
async function clearAnswered(): Promise<void> {
  const read = <A>(atom: Atom.Atom<A>) => appAtomRegistry.get(atom);
  for (const { request } of await Notifications.getPresentedNotificationsAsync()) {
    const push = botPushData(request);
    if (push === null) continue;
    const environmentId = EnvironmentId.make(push.environmentId);
    if (push.kind !== "answered") {
      if (!waitsForAnswer(push.kind) || !rowsCurrent(read, environmentId)) continue;
      const threads =
        push.kind === "asks"
          ? read(environmentThreadShells.threadShellsAtom).filter(
              (thread) => thread.environmentId === environmentId && isBotThread(thread),
            )
          : [
              read(
                environmentThreadShells.threadShellAtom({
                  environmentId,
                  threadId: ThreadId.make(push.threadId),
                }),
              ),
            ];
      if (threads.some((thread) => thread !== null && asks(thread))) continue;
    }
    await Notifications.dismissNotificationAsync(request.identifier);
  }
}

/** Opens the conversation at the question a push was about, in the reply thread it stands in. */
export function openAtBotQuestion(data: Record<string, unknown> | null | undefined): void {
  const { environmentId, messageId, threadId } = data ?? {};
  if (
    typeof environmentId !== "string" ||
    typeof threadId !== "string" ||
    typeof messageId !== "string"
  )
    return;
  requestThreadMessageJump(
    scopedThreadKey(EnvironmentId.make(environmentId), ThreadId.make(threadId)),
    MessageId.make(messageId),
  );
}

/** Puts a reply that never arrived back in the thread's composer; its notification is gone. */
export async function restoreUnsentReply(
  data: Record<string, unknown> | null | undefined,
): Promise<void> {
  const text = unsentReplyText(data);
  if (text === null) return;
  const key = scopedThreadKey(
    EnvironmentId.make(String(data?.environmentId)),
    ThreadId.make(String(data?.threadId)),
  );
  // Loading logs its own failure, and the words must not go with it.
  await waitForComposerDraftsLoaded().catch(() => undefined);
  const existing = getComposerDraftSnapshot(key).text;
  appendComposerDraftText(key, existing.trim() === "" ? text : `\n\n${text}`);
}

/** App-lifetime upkeep of bots' notifications against what the environments say now. */
export function installBotNotifications(): () => void {
  if (Platform.OS !== "ios") return () => undefined;
  const refresh = () => {
    if (AppState.currentState !== "active") return;
    void clearAnswered().catch((error: unknown) => {
      console.warn("[notifications] could not clear answered questions", error);
    });
  };
  const appState = AppState.addEventListener("change", refresh);
  const unsubscribers = [appAtomRegistry.subscribe(openAsksKeyAtom, refresh)];
  return () => {
    appState.remove();
    for (const unsubscribe of unsubscribers) unsubscribe();
  };
}

let registration = Promise.resolve();

async function registerText(): Promise<void> {
  const m = await getMessages();
  native?.setText({
    notSent: m(msg("Reply not sent")),
    closed: m(msg("Already answered or withdrawn")),
    closedNotSent: m(msg("Already answered or withdrawn. Your reply was not sent")),
    notSilenced: m(msg("Not silenced. It may sound again")),
  });
  // One at a time: Expo rewrites the whole set on each call, so parallel calls drop some.
  for (const { identifier, actions } of botNotificationCategories(m))
    await Notifications.setNotificationCategoryAsync(identifier, actions);
}

/** Gives iOS the buttons of bots' notifications, and again in the new language when it changes. */
export function BotNotificationText() {
  const locale = useLocale();
  const registeredLocale = useRef<string | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- iOS keeps button titles from the last registration, so a language switch registers them again
  useEffect(() => {
    if (Platform.OS !== "ios" || registeredLocale.current === locale) return;
    registeredLocale.current = locale;
    registration = registration.then(registerText).catch((error: unknown) => {
      console.warn("[notifications] could not register reply buttons", error);
    });
  }, [locale]);
  return null;
}
