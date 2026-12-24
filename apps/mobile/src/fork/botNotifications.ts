import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import type { BotPushData, BotPushKind } from "@t3tools/shared/fork/botPush";
import { BOT_ACTION, botPushCategory } from "@t3tools/shared/fork/botPush";
import {
  DEFAULT_ACTION_IDENTIFIER,
  type Notification,
  type NotificationAction,
  type NotificationBehavior,
  type NotificationRequest,
} from "expo-notifications";
import { msg } from "gt-react-native";

import { requestThreadMessageJump } from "../features/threads/threadMessageJump";
import type { MessageResolver } from "../i18n/messages";
import { scopedThreadKey } from "../lib/scopedEntities";

/** Pushes that wait for an answer. `missed` only reports, so it stays until it is opened. */
const OPEN_KINDS: ReadonlySet<string> = new Set<BotPushKind>(["ask", "asks", "page"]);
const PUSH_KINDS: ReadonlySet<string> = new Set<BotPushKind>([
  "ask",
  "asks",
  "page",
  "missed",
  "answered",
]);
/** What the native module posts for a reply it could not deliver. */
const UNSENT_KIND = "unsent";

const text = (data: Record<string, unknown> | null | undefined, key: string) => {
  const value = data?.[key];
  return typeof value === "string" && value !== "" ? value : null;
};

/** Whether the person opened the notification. Its buttons answer it without opening anything. */
export function isNotificationTap(response: unknown): boolean {
  const action = (response as { readonly actionIdentifier?: unknown } | null)?.actionIdentifier;
  return action === undefined || action === DEFAULT_ACTION_IDENTIFIER;
}

/** What a bot's push carries, or null for any other notification. */
export function botPushData(
  request: Pick<NotificationRequest, "identifier" | "content">,
): Pick<BotPushData, "kind" | "notificationId" | "environmentId" | "threadId"> | null {
  const data = request.content.data;
  const kind = text(data, "kind");
  const environmentId = text(data, "environmentId");
  if (kind === null || !PUSH_KINDS.has(kind) || environmentId === null) return null;
  return {
    kind: kind as BotPushKind,
    notificationId: text(data, "notificationId") ?? request.identifier,
    environmentId,
    // An `answered` push names no thread: it only clears its notification.
    threadId: text(data, "threadId") ?? "",
  };
}

export const waitsForAnswer = (kind: BotPushKind) => OPEN_KINDS.has(kind);

/** Opens the conversation at the question a push was about, in the reply thread it stands in. */
export function openAtBotQuestion(data: Record<string, unknown> | null | undefined): void {
  const environmentId = text(data, "environmentId");
  const threadId = text(data, "threadId");
  const messageId = text(data, "messageId");
  if (environmentId === null || threadId === null || messageId === null) return;
  requestThreadMessageJump(
    scopedThreadKey(EnvironmentId.make(environmentId), ThreadId.make(threadId)),
    MessageId.make(messageId),
  );
}

/** The words of a reply that did not arrive, so opening its notification can bring them back. */
export function unsentReplyText(data: Record<string, unknown> | null | undefined): string | null {
  return text(data, "kind") === UNSENT_KIND ? text(data, "text") : null;
}

/** How a bot's notification shows while the app is open, or null for any other notification. */
export function botForegroundBehavior(
  notification: Pick<Notification, "request">,
  threadOnScreen: boolean,
): NotificationBehavior | null {
  const unsent = text(notification.request.content.data, "kind") === UNSENT_KIND;
  const push = botPushData(notification.request);
  if (!unsent && push === null) return null;
  const shows = unsent || push?.kind === "page" || (push?.kind !== "answered" && !threadOnScreen);
  return {
    shouldShowBanner: shows,
    shouldShowList: shows,
    shouldPlaySound: shows && push?.kind === "page",
    shouldSetBadge: false,
  };
}

/** Everything the phone must know about a push before it arrives: which buttons it can have. */
export function botNotificationCategories(resolve: MessageResolver) {
  // iOS asks for Face ID before it delivers these, so a locked phone cannot answer for its owner.
  const answers = { opensAppToForeground: false, isAuthenticationRequired: true };
  const reply: NotificationAction = {
    identifier: BOT_ACTION.reply,
    buttonTitle: resolve(msg({ context: "button on a notification: type an answer" })`Reply`),
    textInput: {
      submitButtonTitle: resolve(
        msg({ context: "button on a notification: send the typed answer" })`Send`,
      ),
      placeholder: resolve(msg("Your answer")),
    },
    options: answers,
  };
  const gotIt: NotificationAction = {
    identifier: BOT_ACTION.seen,
    buttonTitle: resolve(msg({ context: "button that silences an urgent question" })`Got it`),
    options: { opensAppToForeground: false, isAuthenticationRequired: false },
  };
  return (["ask", "page"] as const).flatMap((kind) =>
    [0, 2, 3].map((choices) => ({
      identifier: botPushCategory(kind, choices),
      actions: [
        ...Array.from({ length: choices }, (_, index): NotificationAction => ({
          identifier: `${BOT_ACTION.choice}${index + 1}`,
          buttonTitle: `${index + 1}`,
          options: answers,
        })),
        // iOS shows four buttons at most, and a page always keeps the one that silences it.
        ...(kind === "page" && choices === 3 ? [] : [reply]),
        ...(kind === "page" ? [gotIt] : []),
      ],
    })),
  );
}
