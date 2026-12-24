// oxlint-disable effecttsgo/global-date -- mutes end by the clock on the person's own wall.
import type { BotNotificationSettings, BotNotifyLevel } from "@t3tools/contracts";

// What the server puts in a bot's push and the phone acts on, in one place so they agree.

/** Why a push arrived. `answered` replaces a question that no longer waits. */
export type BotPushKind = "ask" | "asks" | "page" | "missed" | "answered";

/** The strings under the push's `data`. The phone reads them; nothing else travels. */
export type BotPushData = {
  readonly kind: BotPushKind;
  /** The notification's id on the phone. */
  readonly notificationId: string;
  readonly environmentId: string;
  readonly threadId: string;
  readonly deepLink: string;
  /** The question it is about, which may stand in a reply thread. */
  readonly messageId?: string;
  /**
   * Where an answer goes. Its token can answer this one ask while it waits, and stays the same for
   * every push about it.
   */
  readonly replyUrl?: string;
};

/** Under half a minute: iOS plays its default sound instead of a longer one. */
export const PAGE_SOUND = "page.caf";

/** Webhooks under this id are answers from a notification, not deliveries for a task. */
export const BOT_REPLY_HOOK = "bot-reply";

export const BOT_ACTION = { reply: "bot_reply", seen: "bot_seen", choice: "bot_choice_" } as const;

/**
 * iOS fixes a category's buttons when the app registers it, so a push picks one by how many
 * choices it lists and the buttons carry their numbers.
 */
export const botPushCategory = (kind: "ask" | "page", choices: number) =>
  choices === 0 ? `bot_${kind}` : `bot_${kind}_${choices}`;

/** What the phone posts to `replyUrl`. `id` stays the same when it tries again. */
export type BotPushReply = { readonly id: string } & (
  | { readonly action: "reply"; readonly text: string }
  /** Counted from 1, as the button shows it. */
  | { readonly action: "choice"; readonly choice: number }
  | { readonly action: "seen" }
);

/** A mute with no end. A level could not say it, since a bot's own level outranks the general one. */
export const MUTED_FOREVER = "9999-12-31T00:00:00.000Z";
const MUTE_MORNING_HOUR = 8;

/** When a mute that starts at `now` ends, in the person's own time zone. */
export const muteUntil = {
  hour: (now: Date) => new Date(now.getTime() + 3_600_000).toISOString(),
  tomorrow: (now: Date) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, MUTE_MORNING_HOUR).toISOString(),
  always: () => MUTED_FOREVER,
} as const;

export const QUOTED_ANSWER = 'My answer to "';

/**
 * An answer given outside the thread, with its question: the bot may have asked something else
 * since, and must not take a bare "Yes" for the answer to that.
 */
export const quotedAnswer = (question: string, text: string) =>
  `${QUOTED_ANSWER}${question.replaceAll(/\s+/g, " ").trim()}": ${text}`;

const mutedAt = (mutedUntil: string | null | undefined, nowMs: number) =>
  mutedUntil != null && Date.parse(mutedUntil) > nowMs;

/** How far the bot may go now, its mute and the general one included. */
export function botNotifyLevel(
  settings: BotNotificationSettings,
  botId: string,
  nowMs: number,
): BotNotifyLevel {
  const own = settings.bots[botId];
  return mutedAt(settings.mutedUntil, nowMs) || mutedAt(own?.mutedUntil, nowMs)
    ? "nothing"
    : (own?.level ?? settings.level);
}
