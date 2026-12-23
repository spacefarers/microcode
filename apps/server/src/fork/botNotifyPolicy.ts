import { BotPage, type BotNotificationSettings, type BotNotifyLevel } from "@t3tools/contracts";
import { botNotifyLevel } from "@t3tools/shared/fork/botPush";
import * as Schema from "effect/Schema";

// Who gets told what, and when. Nothing here reads a clock, a database or the network: the service
// asks for the next step, carries it out, records it and asks again.

const DAY_MS = 24 * 3_600_000;
/** Two pages never sound over each other. */
const PAGE_SPACING_MS = 30_000;
const RETRY_MS = 60_000;
const RETRY_MAX_MS = 3_600_000;
/** Older questions belong to work the person has moved on from. */
const QUESTION_MAX_AGE_MS = 3 * DAY_MS;
const FORGET_AFTER_MS = 7 * DAY_MS;
const KEYS_KEPT = 30;
const SENT_KEPT = 20;
const RUNS_KEPT = 5;

const Millis = Schema.Number;

/** What a notification on the phone is about, and so what an answer from there answers. */
const SentAsk = Schema.Struct({
  notificationId: Schema.String,
  /** The asks of this conversation that it shows. */
  keys: Schema.Array(Schema.String),
  /** It is about several asks, so it cannot be answered in place. */
  several: Schema.Boolean,
  text: Schema.String,
  choices: Schema.Array(Schema.String),
});
export type SentAsk = typeof SentAsk.Type;

const OpenPage = Schema.Struct({
  ...BotPage.fields,
  /** Names it for good. `at` moves when the person answers something else meanwhile. */
  key: Schema.String,
  /** Times it sounded, as far as Apple says. */
  sends: Schema.Int,
  lastSentAt: Schema.NullOr(Millis),
  /** When to try again after a send that failed. */
  retryAt: Schema.NullOr(Millis),
  /** The runs it was opened and asked again in. */
  runIds: Schema.Array(Schema.String),
  /** It went out as an ordinary push, because the bot may not sound now. It never sounds later. */
  soft: Schema.Boolean,
});
export type OpenPage = typeof OpenPage.Type;

const Conversation = Schema.Struct({
  /** Asks already dealt with, newest last, so none is sent twice. */
  keys: Schema.Array(Schema.String),
  /**
   * Runs that paged. A bot asks the same in a message then, which needs no push of its own. Once
   * the page is answered, the run may go on to something new, so only the same words count.
   */
  pagedRuns: Schema.Array(
    Schema.Struct({ runId: Schema.String, question: Schema.String, answered: Schema.Boolean }),
  ),
  /** Pushes of its questions since the person last wrote here. */
  pushes: Schema.Int,
  since: Millis,
  /** A bot asks again on its own; only the first of those may push. */
  reminded: Schema.Boolean,
  page: Schema.NullOr(OpenPage),
  /** The page nobody answered. It stays on the lock screen until the person writes here. */
  missed: Schema.NullOr(Schema.Struct({ key: Schema.String, at: Millis })),
  /** Pages that went out as ordinary pushes since the person last wrote here. */
  softPages: Schema.Int,
  /** When a page of this bot last started to sound. */
  rangAt: Schema.NullOr(Millis),
  /** What the phone may still show for this conversation, newest last. */
  sent: Schema.Array(SentAsk),
});
export type Conversation = typeof Conversation.Type;

const OnPhone = Schema.Struct({
  id: Schema.String,
  /** Tells this notification from an earlier one that was cleared, which the relay remembers. */
  round: Schema.Int,
  /** The conversations it is about. */
  threadIds: Schema.Array(Schema.String),
  /** It was sent, but nobody confirmed that it arrived. */
  maybe: Schema.Boolean,
  /** Set while clearing it fails. */
  staleSince: Schema.NullOr(Millis),
  retryAt: Schema.NullOr(Millis),
});

export const NotifyState = Schema.Struct({
  threads: Schema.Record(Schema.String, Conversation),
  rounds: Schema.Int,
  onPhone: Schema.Array(OnPhone),
  lastPushAt: Schema.NullOr(Millis),
  pushFailures: Schema.Int,
  pushRetryAt: Schema.NullOr(Millis),
  lastPageAt: Schema.NullOr(Millis),
  /** When the pages of the last day started to sound. */
  pages: Schema.Array(Millis),
});
export type NotifyState = typeof NotifyState.Type;

export const emptyState: NotifyState = {
  threads: {},
  rounds: 0,
  onPhone: [],
  lastPushAt: null,
  pushFailures: 0,
  pushRetryAt: null,
  lastPageAt: null,
  pages: [],
};

const newConversation = (nowMs: number): Conversation => ({
  keys: [],
  pagedRuns: [],
  pushes: 0,
  since: nowMs,
  reminded: false,
  page: null,
  missed: null,
  softPages: 0,
  rangAt: null,
  sent: [],
});

/** Something a bot's conversation waits on the person for. */
export interface Ask {
  readonly kind: "question" | "request" | "page";
  readonly key: string;
  /** The keys of the same question as it was asked before, until a reminder. */
  readonly earlier: ReadonlyArray<string>;
  /** Reminders the bot had of it. */
  readonly reminders: number;
  readonly text: string;
  readonly at: number;
  /** Asked in a run that began with nobody answering a page. */
  readonly repeated: boolean;
  /** The run a question was asked in. */
  readonly runId: string | null;
}

/** What a bot's own conversation shows now. */
export interface Bot {
  readonly threadId: string;
  readonly botId: string;
  /** Its open questions and any request that blocks it. Pages are in the state. */
  readonly asks: ReadonlyArray<Ask>;
  /** When the person last wrote in it. */
  readonly answeredAt: number | null;
  /** The same, but only with the conversation in front of them: not from a notification. */
  readonly readAt: number | null;
  /** The person archived it. Nothing more goes out, but it still hears how its page ended. */
  readonly archived: boolean;
}

export interface Computer {
  readonly lastInputAt: number;
  readonly lockedAt: number | null;
  readonly reportedAt: number;
}

export interface World {
  readonly nowMs: number;
  readonly startedAt: number;
  readonly settings: BotNotificationSettings;
  readonly computers: Iterable<Computer>;
  readonly bots: ReadonlyArray<Bot>;
  readonly state: NotifyState;
}

export interface DueAsk extends Ask {
  readonly threadId: string;
}

export type Step =
  /** The person wrote: only what is about the asks still `pending` counts from here on. */
  | {
      readonly type: "answered";
      readonly threadId: string;
      readonly pending: ReadonlyArray<string>;
      /** The notifications that stay. */
      readonly sent: ReadonlyArray<SentAsk>;
    }
  | { readonly type: "forget"; readonly threadId: string }
  /** Not to be sent: a limit or the one-reminder rule holds it back for good. */
  | { readonly type: "skip"; readonly threadId: string; readonly key: string }
  | { readonly type: "push"; readonly asks: ReadonlyArray<DueAsk> }
  | { readonly type: "page"; readonly threadId: string; readonly page: OpenPage }
  | { readonly type: "give-up"; readonly threadId: string; readonly page: OpenPage }
  | {
      readonly type: "clear";
      readonly notificationId: string;
      /** Nothing to say in its place: the conversation still waits, or it may never have arrived. */
      readonly quiet: boolean;
    }
  /** Nothing to do before `at`, or before something changes. */
  | { readonly type: "wait"; readonly at: number | null };

const pageKey = (at: string) => `page:${at}`;
export const questionKey = (askedAt: string) => `asked:${askedAt}`;
export const requestKey = (id: string) => `request:${id}`;
const isQuestionKey = (key: string) => key.startsWith("asked:");
const askedAtOf = (key: string) => Date.parse(key.slice("asked:".length));

const words = (text: string) =>
  text
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu)
    ?.join(" ") ?? "";
const sameQuestion = (a: string, b: string) => words(a) === words(b);

/** Whether a question only repeats what the bot paged about in the same run. */
const repeatsPage = ({ pagedRuns }: Conversation, { runId, text }: Ask) =>
  pagedRuns.some(
    (paged) => paged.runId === runId && (!paged.answered || sameQuestion(paged.question, text)),
  );

/** Whether the person is at a computer, and since when they are not. */
export function presence({
  nowMs,
  startedAt,
  settings,
  computers,
}: Pick<World, "nowMs" | "startedAt" | "settings" | "computers">) {
  let awaySince = startedAt;
  let leavesAt: number | null = null;
  for (const { lastInputAt, lockedAt } of computers) {
    const idleAt = lastInputAt + settings.idleSeconds * 1_000;
    // A screen that locks itself minutes later does not start the person's absence again.
    const awayAt = lockedAt === null ? idleAt : Math.min(lockedAt, idleAt);
    awaySince = Math.max(awaySince, Math.min(awayAt, nowMs));
    if (lockedAt === null && idleAt > nowMs) leavesAt = Math.max(leavesAt ?? 0, idleAt);
  }
  return leavesAt === null
    ? {
        at: "away" as const,
        since: awaySince,
        // Right after a start, computers in use may not have reported yet.
        knownAt: startedAt + settings.reconnectSeconds * 1_000,
      }
    : { at: "computer" as const, leavesAt };
}

/** Whether a page that starts now may sound, given the level, the daily cap and the last one. */
export function maySound(
  { settings, state, nowMs }: Pick<World, "settings" | "state" | "nowMs">,
  level: BotNotifyLevel,
  conversation: Conversation | undefined,
): boolean {
  const today = state.pages.filter((at) => at > nowMs - DAY_MS).length;
  const rangAt = conversation?.rangAt ?? null;
  return (
    level === "page" &&
    today < settings.pagesPerDay &&
    (rangAt === null || nowMs >= rangAt + settings.pageCooldownSeconds * 1_000)
  );
}

/** Whether the conversation still waits on something this notification shows. */
function stillWaits(conversation: Conversation, sent: SentAsk, bot: Bot): boolean {
  const { page, missed } = conversation;
  const wentOut = (key: string) =>
    conversation.keys.includes(key) && conversation.sent.some(({ keys }) => keys.includes(key));
  // The bot asked again, and until the new words go out, the old ones stand.
  const open = new Set(
    bot.asks.flatMap(({ key, earlier }) => (wentOut(key) ? [key] : [key, ...earlier])),
  );
  if (page !== null) open.add(page.key);
  if (missed !== null) open.add(missed.key);
  return sent.keys.some((key) => open.has(key));
}

/** Whether an answer to a notification still answers something. `bot` must be read just now. */
export function takesAnswer(conversation: Conversation, sent: SentAsk, bot: Bot): boolean {
  const [key] = sent.keys;
  if (key === undefined || sent.several) return false;
  const { page, missed } = conversation;
  const open = page?.key === key ? Date.parse(page.at) : missed?.key === key ? missed.at : null;
  if (open !== null) return bot.answeredAt === null || bot.answeredAt < open;
  return isQuestionKey(key) && bot.asks.some(({ kind }) => kind === "question");
}

/** The next thing to do. The service records each step before it asks for another. */
export function nextStep(world: World): Step {
  const { nowMs, settings, state } = world;
  const bots = new Map(world.bots.map((bot) => [bot.threadId, bot]));
  const where = presence(world);
  let wakeAt: number | null = null;
  const wakeBy = (at: number) => void (wakeAt = Math.min(wakeAt ?? at, at));
  /** The mute may end while the bot still waits. */
  const wakeByUnmute = (botId: string) => {
    for (const until of [settings.mutedUntil, settings.bots[botId]?.mutedUntil])
      if (until != null && Date.parse(until) > nowMs) wakeBy(Date.parse(until));
  };

  for (const [threadId, conversation] of Object.entries(state.threads)) {
    const bot = bots.get(threadId);
    // A deleted or archived bot waits on nobody.
    if (bot === undefined) return { type: "forget", threadId };
    const startedAt =
      conversation.page === null ? conversation.since : Date.parse(conversation.page.at);
    if (bot.answeredAt !== null && bot.answeredAt >= startedAt) {
      // A message decides no request and may not be about a question, so what was sent stays sent.
      const pending = bot.asks.flatMap(({ key, earlier }) => [key, ...earlier]);
      const rest = { ...conversation, page: null, missed: null };
      const sent = conversation.sent.filter((one) => stillWaits(rest, one, bot));
      return { type: "answered", threadId, pending, sent };
    }
    if (
      conversation.page === null &&
      conversation.missed === null &&
      bot.asks.length === 0 &&
      conversation.since < nowMs - FORGET_AFTER_MS
    )
      return { type: "forget", threadId };
  }

  const open = world.bots.flatMap((bot) => {
    const conversation = state.threads[bot.threadId];
    return conversation?.page ? [{ bot, conversation, page: conversation.page }] : [];
  });
  // The page that has waited longest sounds first.
  open.sort(
    (a, b) =>
      (a.page.lastSentAt ?? Date.parse(a.page.at)) - (b.page.lastSentAt ?? Date.parse(b.page.at)),
  );
  const softPages: DueAsk[] = [];
  for (const { bot, conversation, page } of open) {
    const { threadId, botId } = bot;
    const answerBy = Date.parse(page.answerBy);
    if (nowMs >= answerBy) return { type: "give-up", threadId, page };
    wakeBy(answerBy);
    if (page.seenAt !== undefined || page.soft || bot.archived) continue;
    const level = botNotifyLevel(settings, botId, nowMs);
    if (level === "nothing") {
      wakeByUnmute(botId);
      continue;
    }
    const readyAt = where.at === "computer" ? where.leavesAt : where.knownAt;
    if (page.sends === 0 && !maySound(world, level, conversation)) {
      const at = Math.max(readyAt, page.retryAt ?? 0);
      const soundsAt = (conversation.rangAt ?? 0) + settings.pageCooldownSeconds * 1_000;
      if (level === "page" && soundsAt > nowMs) wakeBy(soundsAt);
      if (conversation.softPages >= settings.pushesPerBot) continue;
      if (at > nowMs) wakeBy(at);
      else
        softPages.push({
          kind: "page",
          key: page.key,
          earlier: [],
          reminders: 0,
          text: page.question,
          at: Date.parse(page.at),
          repeated: false,
          runId: null,
          threadId,
        });
      continue;
    }
    if (level !== "page" || page.sends > settings.pageGapsSeconds.length) continue;
    const planned =
      page.lastSentAt !== null
        ? page.lastSentAt + settings.pageGapsSeconds[page.sends - 1]! * 1_000
        : where.at === "computer"
          ? Math.min(Date.parse(page.at) + settings.computerFirstSeconds * 1_000, readyAt)
          : readyAt;
    const at = Math.max(
      planned,
      page.retryAt ?? 0,
      state.lastPageAt === null ? 0 : state.lastPageAt + PAGE_SPACING_MS,
    );
    if (at <= nowMs) return { type: "page", threadId, page };
    if (at < answerBy) wakeBy(at);
  }
  // Urgent all the same, so they wait for no gap and no other question.
  if (softPages.length > 0) return { type: "push", asks: softPages };

  const waited = new Set(
    world.bots.flatMap((bot) => {
      const conversation = state.threads[bot.threadId];
      return (conversation?.sent ?? [])
        .filter((sent) => stillWaits(conversation!, sent, bot))
        .map(({ notificationId }) => notificationId);
    }),
  );
  for (const { id, maybe, retryAt, threadIds } of state.onPhone) {
    if (waited.has(id)) continue;
    if (retryAt !== null && retryAt > nowMs) {
      wakeBy(retryAt);
      continue;
    }
    const quiet =
      maybe ||
      threadIds.some((threadId) => {
        const bot = bots.get(threadId);
        const conversation = state.threads[threadId];
        const shown = conversation?.sent.find(({ notificationId }) => notificationId === id);
        // A bot that is archived, deleted or on another machine may well have it open still, and
        // one that asked again waits all the same.
        return (
          bot === undefined ||
          bot.asks.some(({ earlier }) => earlier.some((key) => shown?.keys.includes(key))) ||
          (conversation?.page ?? null) !== null
        );
      });
    return { type: "clear", notificationId: id, quiet };
  }

  const due: DueAsk[] = [];
  for (const bot of world.bots) {
    const conversation = state.threads[bot.threadId];
    for (const ask of bot.asks) {
      if (ask.at < nowMs - QUESTION_MAX_AGE_MS) continue;
      if (conversation?.keys.includes(ask.key)) continue;
      if (ask.kind === "question") {
        if (conversation && repeatsPage(conversation, ask)) continue;
        // They wrote here after it was asked, so they have seen it.
        const paged = conversation?.pagedRuns.some(({ runId }) => runId === ask.runId) === true;
        const seenAt = (paged ? bot.answeredAt : bot.readAt) ?? -Infinity;
        if (seenAt >= ask.at) continue;
        // They hear of it twice, once from a reminder, and not again after a page they missed.
        const told = (key: string) =>
          conversation?.keys.includes(key) === true || seenAt >= askedAtOf(key);
        if (ask.reminders > 0 && conversation?.reminded === true) continue;
        if (ask.reminders > 1 && ask.earlier.filter(told).length > 1) continue;
      }
      if (bot.archived) continue;
      if (botNotifyLevel(settings, bot.botId, nowMs) === "nothing") {
        wakeByUnmute(bot.botId);
        continue;
      }
      if (
        ask.kind === "question" &&
        conversation !== undefined &&
        (conversation.pushes >= settings.pushesPerBot || (ask.repeated && conversation.reminded))
      )
        return { type: "skip", threadId: bot.threadId, key: ask.key };
      due.push({ ...ask, threadId: bot.threadId });
    }
  }
  if (due.length > 0) {
    const pushAt = Math.max(
      Math.min(...due.map((ask) => ask.at)) + settings.gatherSeconds * 1_000,
      (where.at === "computer" ? where.leavesAt : where.since) + settings.leaveGraceSeconds * 1_000,
      where.at === "computer" ? 0 : where.knownAt,
      state.lastPushAt === null ? 0 : state.lastPushAt + settings.pushGapSeconds * 1_000,
      state.pushRetryAt ?? 0,
    );
    if (where.at === "away" && pushAt <= nowMs) return { type: "push", asks: due };
    // While they are at a computer, their next input moves this and nothing is sent.
    wakeBy(Math.max(pushAt, where.at === "computer" ? where.leavesAt : 0));
  }
  return { type: "wait", at: wakeAt };
}

export const patch = (
  state: NotifyState,
  threadId: string,
  nowMs: number,
  change: Partial<Conversation>,
): NotifyState => ({
  ...state,
  threads: {
    ...state.threads,
    [threadId]: { ...(state.threads[threadId] ?? newConversation(nowMs)), ...change },
  },
});

const onPhone = (
  state: NotifyState,
  id: string,
  threadIds: ReadonlyArray<string>,
  maybe: boolean,
): NotifyState => {
  const shown = state.onPhone.find((other) => other.id === id);
  return {
    ...state,
    rounds: state.rounds + (shown ? 0 : 1),
    onPhone: [
      ...state.onPhone.filter((other) => other !== shown),
      {
        id,
        round: shown?.round ?? state.rounds + 1,
        threadIds,
        maybe: maybe && shown?.maybe !== false,
        staleSince: null,
        retryAt: null,
      },
    ],
  };
};

const withSent = (all: ReadonlyArray<SentAsk>, sent: SentAsk) =>
  [...all.filter(({ notificationId }) => notificationId !== sent.notificationId), sent].slice(
    -SENT_KEPT,
  );

const withKeys = (keys: ReadonlyArray<string>, key: string) =>
  [...keys.filter((known) => known !== key), key].slice(-KEYS_KEPT);

/**
 * The state just before a send. The phone may show it, and answer it, before the server hears back
 * from the relay, or when it never does.
 */
export function sending(
  state: NotifyState,
  notificationId: string,
  asks: ReadonlyArray<Pick<DueAsk, "threadId" | "key" | "text">>,
  choices: ReadonlyArray<string>,
  nowMs: number,
): NotifyState {
  const threadIds = [...new Set(asks.map(({ threadId }) => threadId))];
  let next = onPhone(state, notificationId, threadIds, true);
  for (const threadId of threadIds) {
    const own = asks.filter((ask) => ask.threadId === threadId);
    next = patch(next, threadId, nowMs, {
      sent: withSent(next.threads[threadId]?.sent ?? [], {
        notificationId,
        keys: own.map(({ key }) => key),
        several: asks.length > 1,
        text: own[0]!.text,
        choices,
      }),
    });
  }
  return next;
}

/**
 * Opens a page, or asks an open one again. The same question keeps its place and its numbered
 * choices, which the phone may show. Other words start over, but take what is left of a round that
 * still sounds: a bot that learns more must not make its own alarm weaker, or longer.
 */
export function openPage(
  state: NotifyState,
  threadId: string,
  text: Pick<BotPage, "question" | "why" | "ifNoAnswer" | "answerBy" | "choices">,
  runId: string | null,
  nowMs: number,
  at: string,
  sendsMax: number,
): NotifyState {
  const conversation = state.threads[threadId] ?? newConversation(nowMs);
  const open = conversation.page;
  const runIds = runId === null ? [] : [runId];
  const sounding =
    open !== null && open.seenAt === undefined && open.sends > 0 && open.sends < sendsMax;
  const page: OpenPage =
    open !== null && sameQuestion(open.question, text.question)
      ? {
          ...open,
          why: text.why,
          ifNoAnswer: text.ifNoAnswer,
          answerBy: text.answerBy,
          runIds: withKeys(open.runIds, runId ?? "").filter((id) => id !== ""),
        }
      : {
          ...text,
          key: pageKey(at),
          at,
          runIds,
          sends: sounding ? open.sends : 0,
          lastSentAt: null,
          retryAt: null,
          soft: false,
        };
  return patch(state, threadId, nowMs, {
    page,
    missed: null,
    pagedRuns: [
      ...conversation.pagedRuns.filter((paged) => paged.runId !== runId),
      ...runIds.map((id) => ({ runId: id, question: text.question, answered: false })),
    ].slice(-RUNS_KEPT),
  });
}

/** The conversation once its page is over, whether it was withdrawn or ran out of time. */
export function endPage(
  state: NotifyState,
  threadId: string,
  nowMs: number,
  missed: boolean,
): NotifyState {
  const conversation = state.threads[threadId];
  const page = conversation?.page;
  if (!conversation || !page) return state;
  const seen = page.seenAt !== undefined;
  const reached = page.sends > 0 || page.soft || seen;
  return patch(state, threadId, nowMs, {
    page: null,
    // The person may have answered something else while it was open, which moved `at`.
    since: Math.max(conversation.since, Date.parse(page.at)),
    ...(missed && reached ? { missed: { key: page.key, at: nowMs }, reminded: true } : {}),
    // The bot is about to ask again, and that has to get through whatever it sent before.
    ...(missed && !reached ? { reminded: false, pushes: 0 } : {}),
    // One that never reached the person, or no longer stands for it, leaves the bot's question to
    // go out as any other.
    ...(seen || (missed && reached)
      ? {}
      : { pagedRuns: conversation.pagedRuns.filter(({ runId }) => !page.runIds.includes(runId)) }),
  });
}

/** What became of a step that sends. */
export interface Outcome {
  /** Whether Apple took it for at least one phone. */
  readonly delivered: boolean;
  /** The notification, or null when the step only clears one. */
  readonly sent: string | null;
}

/**
 * The state after a step was carried out. `state` may have moved on during a slow send, so each
 * case changes only what the step is about.
 */
export function record(
  state: NotifyState,
  step: Exclude<Step, { type: "wait" }>,
  outcome: Outcome | null,
  nowMs: number,
): NotifyState {
  switch (step.type) {
    case "forget": {
      const { [step.threadId]: _, ...threads } = state.threads;
      return { ...state, threads };
    }
    case "answered": {
      const { [step.threadId]: before, ...threads } = state.threads;
      const pagedRuns = (before?.pagedRuns ?? []).map((paged) => ({ ...paged, answered: true }));
      if (step.pending.length === 0 && pagedRuns.length === 0) return { ...state, threads };
      return patch({ ...state, threads }, step.threadId, nowMs, {
        // The bot may still be writing the question that its page was answered for.
        pagedRuns,
        keys: (before?.keys ?? []).filter((key) => step.pending.includes(key)),
        sent: step.sent,
        // Strictly after the message, so it is not read as an answer again.
        since: nowMs + 1,
      });
    }
    case "skip":
      return patch(state, step.threadId, nowMs, {
        keys: withKeys(state.threads[step.threadId]?.keys ?? [], step.key),
      });
    case "clear": {
      const { notificationId } = step;
      const shown = state.onPhone.find(({ id }) => id === notificationId);
      const staleSince = shown?.staleSince ?? nowMs;
      const others = state.onPhone.filter((other) => other !== shown);
      if (shown && outcome?.delivered === false && nowMs - staleSince <= DAY_MS)
        return {
          ...state,
          onPhone: [...others, { ...shown, staleSince, retryAt: nowMs + RETRY_MS }],
        };
      const threads = Object.entries(state.threads).map(([threadId, conversation]) => {
        const sent = conversation.sent.filter((ask) => ask.notificationId !== notificationId);
        return [threadId, { ...conversation, sent }] as const;
      });
      return { ...state, onPhone: others, threads: Object.fromEntries(threads) };
    }
    case "push": {
      const urgent = step.asks.every(({ kind }) => kind === "page");
      if (!outcome?.delivered || outcome.sent === null) {
        if (!urgent) {
          const wait = Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** Math.min(16, state.pushFailures));
          return { ...state, pushFailures: state.pushFailures + 1, pushRetryAt: nowMs + wait };
        }
        let next = state;
        for (const { key, threadId } of step.asks) {
          const page = next.threads[threadId]?.page;
          if (page?.key === key)
            next = patch(next, threadId, nowMs, { page: { ...page, retryAt: nowMs + RETRY_MS } });
        }
        return next;
      }
      let next: NotifyState = {
        ...onPhone(
          state,
          outcome.sent,
          step.asks.map(({ threadId }) => threadId),
          false,
        ),
        lastPushAt: nowMs,
        pushFailures: 0,
        pushRetryAt: null,
      };
      const counted = new Set<string>();
      for (const ask of step.asks) {
        const before = next.threads[ask.threadId] ?? newConversation(nowMs);
        // Several questions in one push are one push.
        const counts = ask.kind === "question" && !counted.has(ask.threadId);
        if (counts) counted.add(ask.threadId);
        next = patch(next, ask.threadId, nowMs, {
          keys: withKeys(before.keys, ask.key),
          // A request is a new thing each time, and deciding it is not a message that resets this.
          pushes: before.pushes + (counts ? 1 : 0),
          softPages: before.softPages + (ask.kind === "page" ? 1 : 0),
          reminded: before.reminded || ask.repeated,
          ...(before.page?.key === ask.key ? { page: { ...before.page, soft: true } } : {}),
        });
      }
      return next;
    }
    case "page": {
      const conversation = state.threads[step.threadId];
      const page = conversation?.page;
      const reached = outcome?.delivered === true && outcome.sent !== null;
      // It sounded, even when the page was withdrawn or replaced while the relay still answered.
      const started = reached && step.page.sends === 0;
      const paced: NotifyState = {
        ...(reached ? onPhone(state, outcome.sent!, [step.threadId], false) : state),
        lastPageAt: nowMs,
        pages: [...state.pages.filter((at) => at > nowMs - DAY_MS), ...(started ? [nowMs] : [])],
      };
      if (!conversation) return paced;
      const rang = started ? { rangAt: nowMs } : {};
      if (!page || page.key !== step.page.key) return patch(paced, step.threadId, nowMs, rang);
      return patch(
        paced,
        step.threadId,
        nowMs,
        reached
          ? {
              ...rang,
              keys: withKeys(conversation.keys, page.key),
              page: { ...page, sends: page.sends + 1, lastSentAt: nowMs, retryAt: null },
            }
          : { page: { ...page, retryAt: nowMs + RETRY_MS } },
      );
    }
    case "give-up": {
      if (state.threads[step.threadId]?.page?.key !== step.page.key) return state;
      return endPage(state, step.threadId, nowMs, true);
    }
  }
}
