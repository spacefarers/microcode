// oxlint-disable-next-line effecttsgo/node-builtin-import -- notification ids are derived inside plain expressions; Effect's Digest is effectful.
import * as NodeCrypto from "node:crypto";
import {
  CommandId,
  MessageId,
  ThreadId,
  type BotPage,
  type BotQuestionsError,
  type ComputerPresence,
  type EnvironmentId,
  type OrchestrationV2ThreadShell,
  type PageUserInput,
  type PageUserResult,
  type ServerSettings as Settings,
} from "@t3tools/contracts";
import { RELAY_BOT_PUSH_BODY_MAX, type RelayBotPushRequest } from "@t3tools/contracts/relay";
import { askedText, plainLine } from "@t3tools/shared/fork/botHighlight";
import {
  BOT_REPLY_HOOK,
  botNotifyLevel,
  botPushCategory,
  PAGE_SOUND,
  QUOTED_ANSWER,
  quotedAnswer,
  type BotPushData,
  type BotPushKind,
} from "@t3tools/shared/fork/botPush";
import {
  BOT_STAMP_COMMAND,
  botMain,
  isBotGroup,
  openBotQuestion,
  openBotQuestions,
  sameBotStamps,
} from "@t3tools/shared/fork/threadBots";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as HttpClient from "effect/http/HttpClient";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { timingSafeEqualBase64Url } from "../auth/utils.ts";
import { readRelayConnection } from "../cloud/config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { makeRelayEnvironmentClient } from "../relay/relayEnvironmentClient.ts";
import { ScheduledTaskWebhookOrigin } from "../scheduledTasks/ScheduledTaskService.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { replyRoot } from "./botChatRecord.ts";
import * as Policy from "./botNotifyPolicy.ts";
import { hasMoved, isMoving, makeDismissQuestions } from "./botQuestions.ts";
import { isBotMain } from "./bots.ts";

const PAGE_UNANSWERED_PREFIX = "message:bot-page-unanswered:";
/** Only about what it replaces: something else may still wait. */
const SETTLED = { title: "Settled", body: "This was answered or closed." };
const STATE_SECRET = "bot-notifications";
const TOKEN_KEY_SECRET = "bot-notifications-key";
const quotedAnswerLike = `${QUOTED_ANSWER}%`;
const RELAY_TIMEOUT = "10 seconds";
const PUSH_TTL_SECONDS = 24 * 3_600;
const REPLY_MAX_CHARS = 10_000;
/** Longer than it takes to write a message, so a page never ends by an answer to something else. */
const PAGE_HELD_MS = 60_000;
/** Steps in one pass. More means a rule never settles, so the pass stops instead of flooding. */
const STEPS_MAX = 100;

const StateJson = Schema.fromJsonString(Policy.NotifyState);
const decodeState = Schema.decodeUnknownOption(StateJson);
const encodeState = Schema.encodeEffect(StateJson);

const ReplyId = Schema.String.check(Schema.isMinLength(8), Schema.isMaxLength(64));
const ReplyJson = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({
      id: ReplyId,
      action: Schema.Literal("reply"),
      text: Schema.String.check(Schema.isMaxLength(REPLY_MAX_CHARS)),
    }),
    Schema.Struct({
      id: ReplyId,
      action: Schema.Literal("choice"),
      choice: Schema.Int,
    }),
    Schema.Struct({ id: ReplyId, action: Schema.Literal("seen") }),
  ]),
);
const decodeReply = Schema.decodeUnknownOption(ReplyJson);

/** What the phone hears for each outcome of an answer. */
export const REPLY_STATUS = {
  accepted: 200,
  answered: 409,
  invalid: 400,
  unknown: 404,
  failed: 500,
} as const;
export type BotReplyOutcome = keyof typeof REPLY_STATUS;

interface BotNotificationsShape {
  readonly reportPresence: (computer: ComputerPresence) => Effect.Effect<void>;
  /** Silences the page the bot opened at `at`. */
  readonly acknowledge: (threadId: ThreadId, at: string) => Effect.Effect<void>;
  /** Closes questions the person will not answer, named by when each was asked. */
  readonly dismissQuestions: (
    threadId: ThreadId,
    questions: ReadonlyArray<string>,
  ) => Effect.Effect<void, BotQuestionsError>;
  readonly page: (
    threadId: ThreadId,
    /** The run that calls it: the question it asks next is about the same. */
    runId: string | null,
    input: PageUserInput,
  ) => Effect.Effect<PageUserResult>;
  /** An answer from a notification, by the token its push carried. */
  readonly answer: (token: string, body: string) => Effect.Effect<BotReplyOutcome>;
}

const UNAVAILABLE = "This server cannot notify the user. Ask in a `Question:` message instead.";

export class BotNotifications extends Context.Reference<BotNotificationsShape>(
  "microcode/fork/BotNotifications",
  {
    defaultValue: () => ({
      reportPresence: () => Effect.void,
      acknowledge: () => Effect.void,
      dismissQuestions: () => Effect.void,
      page: () => Effect.succeed({ status: "not_sent" as const, message: UNAVAILABLE }),
      answer: () => Effect.succeed("unknown" as const),
    }),
  },
) {}

class PushRefused extends Schema.TaggedError<PushRefused>()("PushRefused", {
  byAll: Schema.Boolean,
}) {}
const isPushRefused = Schema.is(PushRefused);

const digest = (...parts: ReadonlyArray<string>) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(parts)).digest("base64url");

const spell = (ms: number) => {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return minutes < 90 ? `${minutes} min` : `${Math.round(minutes / 60)} h`;
};

const numbered = (choices: ReadonlyArray<string> = []) =>
  choices.map((choice, index) => `${index + 1}. ${choice}`);

const REQUEST_TEXT = {
  question: "Has a question for you. Open Microcode to answer.",
  approval: "Needs your approval. Open Microcode to decide.",
};

type Main = Policy.Bot & {
  readonly shell: OrchestrationV2ThreadShell;
  readonly name: string;
};

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const httpClient = yield* HttpClient.HttpClient;
  const readWebhookOrigin = yield* ScheduledTaskWebhookOrigin;
  const environmentId: EnvironmentId = yield* ServerEnvironment.ServerEnvironmentIdentity.pipe(
    Effect.flatMap((environment) => environment.getEnvironmentId),
  );
  const startedAt = yield* Clock.currentTimeMillis;
  const tokenKey = yield* secrets.getOrCreateRandom(TOKEN_KEY_SECRET, 32);
  const computers = new Map<string, Policy.Computer>();
  /** Bots' own conversations as last read. Events of any other thread change nothing here. */
  let known: ReadonlySet<string> = new Set();
  const changed = yield* Queue.sliding<void>(1);
  const saving = yield* Semaphore.make(1);
  const tellDismissed = yield* makeDismissQuestions;
  let state: Policy.NotifyState = yield* secrets.get(STATE_SECRET).pipe(
    Effect.map((bytes) =>
      Option.flatMap(bytes, (saved) => decodeState(new TextDecoder().decode(saved))),
    ),
    Effect.map(Option.getOrElse(() => Policy.emptyState)),
    Effect.orElseSucceed(() => Policy.emptyState),
  );

  /** Changes the state at once, whoever else is waiting on the network, then saves the latest. */
  const update = Effect.fnUntraced(
    function* (change: (state: Policy.NotifyState) => Policy.NotifyState) {
      const next = change(state);
      if (next === state) return;
      state = next;
      yield* saving.withPermits(1)(
        Effect.suspend(() => encodeState(state)).pipe(
          Effect.flatMap((json) => secrets.set(STATE_SECRET, new TextEncoder().encode(json))),
        ),
      );
    },
    Effect.catch((error) => Effect.logWarning("Could not save what bots sent", { error })),
  );

  const notify = Queue.offer(changed, undefined).pipe(Effect.asVoid);

  const connection = readRelayConnection.pipe(
    Effect.provideService(ServerSecretStore.ServerSecretStore, secrets),
  );

  /** A retry carries the same request id, so it cannot sound twice. */
  const push = Effect.fn("BotNotifications.push")(
    function* (payload: RelayBotPushRequest) {
      const relay = yield* connection;
      if (relay === null) return "nobody" as const;
      const client = yield* makeRelayEnvironmentClient(relay);
      const { devices } = yield* client.bots.pushFromBot({ params: { environmentId }, payload });
      yield* Effect.annotateCurrentSpan({
        "bot_push.devices": devices.length,
        "bot_push.accepted": devices.filter(({ ok }) => ok).length,
      });
      if (devices.length === 0) return "nobody" as const;
      // Also when only some took it: the others get it from a retry, which those do not hear.
      return devices.every(({ ok }) => ok)
        ? ("accepted" as const)
        : yield* new PushRefused({ byAll: devices.every(({ ok }) => !ok) });
    },
    (effect) =>
      effect.pipe(
        Effect.timeout(RELAY_TIMEOUT),
        Effect.retry({ schedule: Schedule.exponential("1 second"), times: 2 }),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.catchIf(
          (error) => isPushRefused(error) && !error.byAll,
          () => Effect.succeed("accepted" as const),
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not send a bot's notification", { cause }).pipe(
            Effect.as("failed" as const),
          ),
        ),
      ),
  );

  /** The words a bot asked with, its run, and whether that run began with a missed page. */
  const readQuestion = Effect.fnUntraced(function* (threadId: ThreadId, messageId: MessageId) {
    const rows = yield* sql<{
      readonly text: string | null;
      readonly runId: string | null;
      readonly repeated: number;
    }>`
      SELECT
        json_extract(message.payload_json, '$.text') AS "text",
        message.run_id AS "runId",
        EXISTS (
          SELECT 1 FROM orchestration_v2_projection_messages AS sent
          WHERE sent.thread_id = message.thread_id AND sent.run_id = message.run_id
            AND substr(sent.message_id, 1, ${PAGE_UNANSWERED_PREFIX.length}) = ${PAGE_UNANSWERED_PREFIX}
        ) AS "repeated"
      FROM orchestration_v2_projection_messages AS message
      WHERE message.thread_id = ${threadId} AND message.message_id = ${messageId}
    `;
    const [row] = rows;
    return { text: row?.text ?? "", runId: row?.runId ?? null, repeated: row?.repeated === 1 };
  });

  /** By when it was written: a later edit of an old message is not an answer. */
  const readAnswered = Effect.fnUntraced(function* (threadId: ThreadId) {
    const rows = yield* sql<{ readonly at: string | null; readonly readAt: string | null }>`
      SELECT
        MAX(created_at) AS "at",
        MAX(CASE WHEN json_extract(payload_json, '$.text') NOT LIKE ${quotedAnswerLike} THEN created_at END) AS "readAt"
      FROM orchestration_v2_projection_messages
      WHERE thread_id = ${threadId} AND role = 'user'
        AND json_extract(payload_json, '$.createdBy') = 'user'
        AND json_extract(payload_json, '$.scheduledTaskId') IS NULL
    `;
    const ms = (at: string | null | undefined) => (at ? Date.parse(at) : null);
    return { answeredAt: ms(rows[0]?.at), readAt: ms(rows[0]?.readAt) };
  });

  const readMain = Effect.fnUntraced(function* (shell: OrchestrationV2ThreadShell) {
    const plain = { earlier: [], reminders: 0, repeated: false, runId: null };
    const request = shell.pendingRuntimeRequest;
    const asks: Policy.Ask[] = [];
    if (request !== null && request.kind !== "auth_refresh") {
      const key = Policy.requestKey(request.id);
      const at = DateTime.toEpochMillis(request.createdAt);
      const text = REQUEST_TEXT[request.kind === "user_input" ? "question" : "approval"];
      asks.push({ ...plain, kind: "request", key, text, at });
    }
    // Until the first sweep lists it, one that an older version stamped by its time alone.
    const stamped =
      shell.group?.questions === undefined
        ? openBotQuestion({
            group: shell.group,
            latestUserAuthoredMessageAt: shell.latestUserAuthoredMessageAt
              ? DateTime.formatIso(shell.latestUserAuthoredMessageAt)
              : null,
          })
        : null;
    if (stamped !== null)
      asks.push({
        ...plain,
        kind: "question",
        key: Policy.questionKey(stamped),
        text: "",
        at: Date.parse(stamped),
      });
    for (const question of openBotQuestions({ group: shell.group })) {
      if (question.card !== undefined) {
        // Like an approval, only the app answers it: a secret typed on the phone's lock screen
        // would arrive as a message.
        asks.push({
          ...plain,
          kind: "request",
          key: Policy.requestKey(question.messageId),
          text: `Needs a secret from you: ${question.card.label}. Open Microcode to enter it.`,
          at: Date.parse(question.at),
        });
        continue;
      }
      const { text, repeated, runId } = yield* readQuestion(shell.id, question.messageId);
      asks.push({
        kind: "question",
        key: Policy.questionKey(question.at),
        earlier: (question.asked ?? []).map(Policy.questionKey),
        reminders: question.reminders?.length ?? 0,
        text: askedText(text) || question.text,
        at: Date.parse(question.at),
        repeated,
        runId,
        messageId: question.messageId,
      });
    }
    const relevant = asks.length > 0 || state.threads[shell.id] !== undefined;
    return {
      shell,
      threadId: shell.id,
      botId: shell.group!.id,
      name: shell.group!.name,
      ...(relevant ? yield* readAnswered(shell.id) : { answeredAt: null, readAt: null }),
      // On its way to another machine it sends nothing, but the move may still fail.
      archived: shell.settledOverride === "settled" || isMoving(shell),
      asks,
    } satisfies Main;
  });

  const readMains = Effect.gen(function* () {
    const own = yield* sql<{ readonly id: ThreadId }>`
      SELECT thread_id AS "id" FROM orchestration_v2_projection_threads
      WHERE deleted_at IS NULL AND archived_at IS NULL
        AND json_extract(payload_json, '$.group.bot') = 1
        AND json_extract(payload_json, '$.group.launched') IS NULL
    `;
    const { threads: shells } =
      own.length === 0
        ? { threads: [] }
        : yield* projections.getShellSnapshot({ threadIds: own.map(({ id }) => id) });
    known = new Set(shells.map(({ id }) => id));
    const groups = new Map<string, OrchestrationV2ThreadShell[]>();
    for (const shell of shells)
      if (isBotGroup(shell.group) && shell.archivedAt === null && !hasMoved(shell))
        groups.set(shell.group.id, [...(groups.get(shell.group.id) ?? []), shell]);
    const mains: Main[] = [];
    for (const members of groups.values()) {
      const main = botMain(
        members.map((member) => ({
          id: member.id,
          group: member.group,
          createdAt: DateTime.formatIso(member.createdAt),
        })),
      );
      const shell = members.find((member) => member.id === main?.id);
      if (shell === undefined) continue;
      // The person archived this bot, so nothing in it waits on them. It still hears how a page
      // that is open ends, since it counts on that.
      if (shell.settledOverride === "settled" && !state.threads[shell.id]?.page) continue;
      mains.push(yield* readMain(shell));
    }
    // A thread the person starts beside the bot's copies its group, page and all.
    const stamped = shells.filter((shell) => shell.group?.page !== undefined).map(({ id }) => id);
    return { mains, stamped };
  });

  /** The same for every push about an ask, so the notification on the phone keeps working. */
  const tokenFor = (threadId: string, key: string) =>
    NodeCrypto.createHmac("sha256", tokenKey)
      .update(JSON.stringify([threadId, key]))
      .digest("base64url");

  /** The relay drops a request id it has seen, so one that was cleared and comes back gets a new one. */
  const roundOf = (notificationId: string) =>
    String(state.onPhone.find(({ id }) => id === notificationId)?.round ?? 0);

  const send = Effect.fnUntraced(function* (input: {
    readonly kind: Exclude<BotPushKind, "answered">;
    /** What it is about. It opens the conversation of the first. */
    readonly asks: ReadonlyArray<Pick<Policy.DueAsk, "threadId" | "key" | "text" | "messageId">>;
    readonly notificationId: string;
    /** The same send keeps its request id through a retry and a restart. */
    readonly event: ReadonlyArray<string>;
    readonly title: string;
    readonly body: string;
    /** What the numbered buttons stand for. */
    readonly choices: ReadonlyArray<string>;
    /** Whether a plain message answers it. Approvals and forms take the app. */
    readonly answerable: boolean;
    readonly ttlSeconds: number;
  }) {
    const { asks, kind, notificationId, choices } = input;
    const { key, messageId, threadId } = asks[0]!;
    const { relayHookBaseUrl } = yield* readWebhookOrigin;
    const replyUrl =
      asks.length > 1 || !input.answerable || relayHookBaseUrl === null
        ? null
        : `${relayHookBaseUrl}/${BOT_REPLY_HOOK}/${tokenFor(threadId, key)}`;
    const nowMs = yield* Clock.currentTimeMillis;
    yield* update((current) => Policy.sending(current, notificationId, asks, choices, nowMs));
    const round = roundOf(notificationId);
    const data: BotPushData = {
      kind,
      notificationId,
      environmentId,
      threadId,
      deepLink: `/threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`,
      ...(messageId === undefined ? {} : { messageId }),
      ...(replyUrl === null ? {} : { replyUrl }),
    };
    const delivery = yield* push({
      requestId: digest(environmentId, ...input.event, round),
      collapseId: notificationId,
      alert: { title: input.title, body: input.body.slice(0, RELAY_BOT_PUSH_BODY_MAX) },
      wakeApp: false,
      sound: kind === "page" ? PAGE_SOUND : kind === "missed" ? null : "default",
      interruptionLevel:
        kind === "page" ? "time-sensitive" : kind === "missed" ? "passive" : "active",
      ...(replyUrl === null
        ? {}
        : { category: botPushCategory(kind === "page" ? "page" : "ask", choices.length) }),
      groupId: digest(environmentId, threadId),
      ttlSeconds: input.ttlSeconds,
      data,
    });
    return {
      delivered: delivery === "accepted",
      sent: notificationId,
    } satisfies Policy.Outcome;
  });

  const pageText = (page: BotPage, hideDetails: boolean, last: string) =>
    hideDetails
      ? "Open Microcode to see what is urgent."
      : [page.question, ...numbered(page.choices), `Why now: ${page.why}`, last].join("\n");

  const untilText = (page: BotPage, nowMs: number) =>
    `No answer in ${spell(Date.parse(page.answerBy) - nowMs)}: ${page.ifNoAnswer}`;

  const sendPush = Effect.fnUntraced(function* (
    asks: ReadonlyArray<Policy.DueAsk>,
    mains: ReadonlyArray<Main>,
    hideDetails: boolean,
    nowMs: number,
  ) {
    const lines = asks.map((ask) => {
      const main = mains.find(({ threadId }) => threadId === ask.threadId)!;
      const page = ask.kind === "page" ? (state.threads[ask.threadId]?.page ?? null) : null;
      return { ask, main, page, text: ask.text };
    });
    const [first] = lines;
    const [ask] = asks;
    if (first === undefined || ask === undefined) return null;
    if (lines.length > 1) {
      const bots = new Set(lines.map(({ main }) => main.botId)).size;
      return yield* send({
        kind: "asks",
        asks,
        notificationId: digest(environmentId, "asks", ...asks.map(({ key }) => key)),
        event: ["asks", ...asks.map(({ threadId, key }) => `${threadId} ${key}`)],
        title: bots === 1 ? "A bot needs answers" : `${bots} bots need an answer`,
        body: hideDetails
          ? "Open Microcode to see them."
          : lines.map(({ main, text }) => `${main.name}: ${plainLine(text, 140)}`).join("\n"),
        choices: [],
        answerable: false,
        ttlSeconds: PUSH_TTL_SECONDS,
      });
    }
    const { main, page, text } = first;
    return yield* send({
      kind: "ask",
      asks,
      notificationId: digest(environmentId, ask.threadId, ask.key),
      event: ["ask", ask.threadId, ask.key],
      title: hideDetails ? "A bot needs an answer" : main.name,
      body: hideDetails
        ? "Open Microcode to see it."
        : page !== null
          ? pageText(page, false, untilText(page, nowMs))
          : plainLine(text, 600) || "Has a question for you.",
      choices: hideDetails ? [] : (page?.choices ?? []),
      answerable: ask.kind !== "request",
      ttlSeconds: PUSH_TTL_SECONDS,
    });
  });

  const tellUnanswered = (threadId: ThreadId, page: Policy.OpenPage) =>
    engine.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`server:bot-page-unanswered:${threadId}:${page.key}`),
      threadId,
      messageId: MessageId.make(`${PAGE_UNANSWERED_PREFIX}${threadId}:${page.key}`),
      text: [
        `The user has not answered your page: ${page.question}`,
        page.seenAt !== undefined
          ? `They silenced it at ${page.seenAt}, so they have seen it.`
          : page.sends > 0 && Policy.hasReached(page)
            ? `It sounded ${page.sends} ${page.sends === 1 ? "time" : "times"} on their phone.`
            : page.soft
              ? "It reached their phone as an ordinary push, without the page sound."
              : "It did not reach their phone, so they may not know.",
        `Take the safe step you named: ${page.ifNoAnswer}`,
        "Then tell the user in one line what you did. A `Question:` you asked about it stays open for when they are back; close it with `close_question` if the answer no longer matters. Don't page about this again.",
      ].join("\n\n"),
      notification: {
        source: { kind: "system" },
        outcome: "updated",
        summary: "Nobody answered the page",
      },
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource: "server",
    });

  const execute = Effect.fn("BotNotifications.step")(function* (
    step: Exclude<Policy.Step, { type: "wait" }>,
    mains: ReadonlyArray<Main>,
    { hideDetails }: Settings["botNotifications"],
    nowMs: number,
  ) {
    switch (step.type) {
      case "answered":
      case "forget":
      case "link":
      case "skip":
        return null;
      case "push":
        return yield* sendPush(step.asks, mains, hideDetails, nowMs);
      case "page":
      case "give-up": {
        const { page, threadId } = step;
        const missed = step.type === "give-up";
        if (missed)
          // One bot that cannot be told must not hold up every other.
          yield* tellUnanswered(ThreadId.make(threadId), page).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Could not tell a bot that nobody answered", { threadId, cause }),
            ),
          );
        const { name, archived } = mains.find((main) => main.threadId === threadId)!;
        // Only one that sounded has a place on the lock screen to update.
        if (missed && (page.lastSentAt === null || page.seenAt !== undefined || archived))
          return null;
        const { key } = page;
        const urgent = hideDetails ? "a bot needs an answer" : name;
        return yield* send({
          kind: missed ? "missed" : "page",
          asks: [{ threadId, key, text: page.question }],
          notificationId: digest(environmentId, threadId, key),
          event: [missed ? "missed" : "page", threadId, key, String(page.sends)],
          title: missed ? `Missed: ${urgent}` : `Urgent: ${urgent}`,
          body: pageText(
            page,
            hideDetails,
            missed ? `Nobody answered, so: ${page.ifNoAnswer}` : untilText(page, nowMs),
          ),
          choices: hideDetails ? [] : (page.choices ?? []),
          answerable: true,
          ttlSeconds: missed
            ? PUSH_TTL_SECONDS
            : Math.max(60, Math.round((Date.parse(page.answerBy) - nowMs) / 1_000)),
        });
      }
      case "clear": {
        // The app removes it when iOS lets it run. Until then the text says that it is settled.
        const delivery = yield* push({
          requestId: digest(
            environmentId,
            "clear",
            step.notificationId,
            roundOf(step.notificationId),
          ),
          collapseId: step.notificationId,
          alert: step.quiet ? null : SETTLED,
          wakeApp: true,
          sound: null,
          interruptionLevel: "passive",
          ttlSeconds: PUSH_TTL_SECONDS,
          data: {
            kind: "answered",
            notificationId: step.notificationId,
            environmentId,
            threadId: "",
            deepLink: "",
          } satisfies BotPushData,
        });
        return { delivered: delivery !== "failed", sent: null };
      }
    }
  });

  /** The page a client shows is a copy, put back if an older client drops it. */
  const mirrorPage = Effect.fnUntraced(
    function* (threadId: ThreadId) {
      const page = state.threads[threadId]?.page ?? null;
      const shown: BotPage | undefined =
        page === null
          ? undefined
          : {
              at: page.at,
              question: page.question,
              why: page.why,
              ifNoAnswer: page.ifNoAnswer,
              answerBy: page.answerBy,
              ...(page.choices === undefined ? {} : { choices: page.choices }),
              ...(page.seenAt === undefined ? {} : { seenAt: page.seenAt }),
            };
      const current = yield* projections.getThreadShell(threadId);
      if (!isBotGroup(current?.group)) return;
      const { page: _, ...rest } = current.group;
      const group = shown === undefined ? rest : { ...rest, page: shown };
      if (sameBotStamps(group, current.group)) return;
      yield* engine.dispatch({
        type: "thread.group.set",
        commandId: CommandId.make(`${BOT_STAMP_COMMAND}${yield* random.uuidV4()}`),
        threadId,
        group,
        expectedGroup: current.group,
      });
    },
    Effect.retry({ times: 2 }),
  );

  /** Does everything due now and returns when to look again. */
  const pass = Effect.gen(function* () {
    let { mains, stamped } = yield* readMains;
    let at: number | null = null;
    for (let steps = 0; ; steps++) {
      const { botNotifications } = yield* settings.getSettings;
      const nowMs = yield* Clock.currentTimeMillis;
      for (const [id, { reportedAt }] of computers)
        if (reportedAt < nowMs - PUSH_TTL_SECONDS * 1_000) computers.delete(id);
      const step = Policy.nextStep({
        nowMs,
        startedAt,
        settings: botNotifications,
        computers: computers.values(),
        bots: mains,
        state,
      });
      if (step.type === "wait") {
        at = step.at;
        break;
      }
      if (steps >= STEPS_MAX) {
        yield* Effect.logWarning("Bot notifications did not settle", { step: step.type });
        at = nowMs + 60_000;
        break;
      }
      const outcome = yield* execute(step, mains, botNotifications, nowMs);
      const doneMs = yield* Clock.currentTimeMillis;
      yield* update((current) => Policy.record(current, step, outcome, doneMs));
      if (["answered", "forget", "link", "skip"].includes(step.type)) continue;
      // A send takes seconds, and the person may have answered another bot meanwhile.
      ({ mains, stamped } = yield* readMains);
    }
    yield* Effect.forEach(
      new Set([...stamped, ...mains.map(({ shell }) => shell.id)]),
      mirrorPage,
      { discard: true },
    );
    return at;
  });

  const run = Effect.gen(function* () {
    while (true) {
      const at = yield* pass.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Bot notifications failed", { cause }).pipe(
            Effect.andThen(Clock.currentTimeMillis),
            Effect.map((nowMs) => nowMs + 60_000),
          ),
        ),
      );
      const nowMs = yield* Clock.currentTimeMillis;
      yield* at === null
        ? Queue.take(changed)
        : Queue.take(changed).pipe(Effect.timeoutOption(Math.max(0, at - nowMs)));
    }
  });

  const presenceNow = Effect.fnUntraced(function* () {
    const { botNotifications } = yield* settings.getSettings;
    return Policy.presence({
      nowMs: yield* Clock.currentTimeMillis,
      startedAt,
      settings: botNotifications,
      computers: computers.values(),
    });
  });

  const reportPresence = Effect.fn("BotNotifications.reportPresence")(
    function* (computer: ComputerPresence) {
      const before = yield* presenceNow();
      const nowMs = yield* Clock.currentTimeMillis;
      const last = computers.get(computer.clientId);
      computers.set(computer.clientId, {
        // Two tabs of one browser share an id, and the idle one must not undo the busy one.
        lastInputAt: Math.max(last?.lastInputAt ?? 0, nowMs - computer.idleSeconds * 1_000),
        lockedAt: computer.locked ? (last?.lockedAt ?? nowMs) : null,
        reportedAt: nowMs,
      });
      if ((yield* presenceNow()).at !== before.at) yield* notify;
    },
    Effect.catch((error) => Effect.logWarning("Could not read the presence settings", { error })),
  );

  const acknowledge = Effect.fn("BotNotifications.acknowledge")(
    function* (threadId: ThreadId, at: string) {
      const seenAt = DateTime.formatIso(yield* DateTime.now);
      const nowMs = yield* Clock.currentTimeMillis;
      yield* update((current) => {
        const page = current.threads[threadId]?.page;
        return !page || page.at !== at || page.seenAt !== undefined
          ? current
          : Policy.patch(current, threadId, nowMs, { page: { ...page, seenAt } });
      });
      yield* mirrorPage(threadId);
    },
    // What was saved holds even when the thread could not show it yet; the next pass tries again.
    (effect) =>
      effect.pipe(
        Effect.catchCause((cause) => Effect.logWarning("Could not silence a page", { cause })),
        Effect.andThen(notify),
      ),
  );

  const dismissQuestions = Effect.fn("BotNotifications.dismissQuestions")(function* (
    threadId: ThreadId,
    questions: ReadonlyArray<string>,
  ) {
    const keys = questions.map(Policy.questionKey);
    // Read while they are still open, to know which of them a page stands for.
    const asks = yield* Effect.gen(function* () {
      const shell = yield* projections.getThreadShell(threadId);
      if (shell === null || !isBotGroup(shell.group)) return [];
      return (yield* readMain(shell)).asks.filter(({ key }) => keys.includes(key));
    }).pipe(Effect.orElseSucceed((): ReadonlyArray<Policy.Ask> => []));
    yield* tellDismissed(threadId, questions);
    const nowMs = yield* Clock.currentTimeMillis;
    yield* update((current) => Policy.dismissed(current, threadId, asks, nowMs));
    yield* notify;
  });

  const page = Effect.fn("BotNotifications.page")(
    function* (threadId: ThreadId, callerRunId: string | null, input: PageUserInput) {
      const result = (status: PageUserResult["status"], message: string): PageUserResult => ({
        status,
        message,
      });
      const refuse = (message: string) => result("not_sent", message);
      const own = yield* projections.getThreadShell(threadId);
      if (!isBotGroup(own?.group) || !(yield* isBotMain(projections, own)))
        return refuse(
          "Only the bot's main conversation can page the user. Ask in a `Question:` message instead.",
        );
      const runId = callerRunId ?? own.activeRunId;
      const nowMs = yield* Clock.currentTimeMillis;
      if (input.stop === true) {
        yield* update((current) => Policy.endPage(current, threadId, nowMs, false));
        yield* mirrorPage(threadId);
        yield* notify;
        return result("stopped", "No page is open now.");
      }
      const { answerWithinMinutes } = input;
      const [question, why, ifNoAnswer] = [input.question, input.why, input.ifNoAnswer].map(
        (text) => text?.trim() || undefined,
      );
      const choices = input.choices?.map((choice) => choice.trim()).filter((choice) => choice);
      if (
        question === undefined ||
        why === undefined ||
        ifNoAnswer === undefined ||
        answerWithinMinutes === undefined
      )
        return refuse(
          "Pass `question`, `why`, `ifNoAnswer` and `answerWithinMinutes`. If you cannot fill in one of them, it is not urgent: ask in a `Question:` message.",
        );
      const { botNotifications } = yield* settings.getSettings;
      const level = botNotifyLevel(botNotifications, own.group.id, nowMs);
      if (level === "nothing" || own.settledOverride === "settled")
        return refuse(
          "The user turned your notifications off for now. Ask in a `Question:` message, and set `wake_me` for when you must take your safe step.",
        );
      const text = {
        question,
        why,
        ifNoAnswer,
        ...(choices === undefined || choices.length < 2 ? {} : { choices }),
        answerBy: DateTime.formatIso(DateTime.makeUnsafe(nowMs + answerWithinMinutes * 60_000)),
      };
      const sendsMax = botNotifications.pageGapsSeconds.length + 1;
      const at = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
      yield* update((current) =>
        Policy.openPage(current, threadId, text, runId, nowMs, at, sendsMax),
      );
      const conversation = state.threads[threadId];
      const opened = conversation?.page;
      const atComputer = (yield* presenceNow()).at === "computer";
      const reachable = (yield* connection) !== null;
      yield* mirrorPage(threadId);
      yield* notify;
      const next = `Now ask the same in a \`Question:\` message and end your turn. Their answer arrives here. If none comes in ${answerWithinMinutes} minutes you are told, so don't set \`wake_me\` for it.`;
      if (!conversation || !opened) return result("not_sent", next);
      if (opened.seenAt !== undefined)
        return result(
          "not_sent",
          `The user silenced this same question already, so it stays quiet. They have seen it. ${next}`,
        );
      if (!atComputer && !reachable)
        return refuse(
          `The user is away and this server is not linked to a relay, so no phone can be reached. It shows when they are back. ${next}`,
        );
      const loud =
        opened.sends > 0
          ? level === "page" && opened.sends < sendsMax
          : !opened.soft &&
            Policy.maySound({ settings: botNotifications, state, nowMs }, level, conversation);
      if (!loud && (opened.sends > 0 || opened.soft))
        return result(
          "pushed",
          `It is on the user's phone already and does not sound again. ${next}`,
        );
      const soft = conversation.softPages < botNotifications.pushesPerBot;
      const how = loud
        ? "sounds on the user's phone, again and again until they answer or silence it"
        : soft
          ? "reaches the user's phone as one ordinary push: a limit or their setting for you allows no page now"
          : "does not reach their phone for now: you have used up what you may send before they answer";
      return atComputer
        ? result(
            "on_computer",
            `It shows on the user's computer now. If they don't react, it ${how}. ${next}`,
          )
        : result(loud ? "paging" : soft ? "pushed" : "not_sent", `It ${how}. ${next}`);
    },
    (effect) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not open a bot's page", { cause }).pipe(
            Effect.as<PageUserResult>({ status: "not_sent", message: UNAVAILABLE }),
          ),
        ),
      ),
  );

  const reopenAfter = Effect.fnUntraced(function* (threadId: ThreadId, key: string, ms: number) {
    const nowMs = yield* Clock.currentTimeMillis;
    yield* update((current) => {
      const page = current.threads[threadId]?.page;
      return page?.key === key
        ? Policy.patch(current, threadId, nowMs, {
            page: { ...page, at: DateTime.formatIso(DateTime.makeUnsafe(nowMs + ms)) },
          })
        : current;
    });
  });

  const answer = Effect.fn("BotNotifications.answer")(
    function* (token: string, body: string) {
      const reply = Option.getOrUndefined(decodeReply(body));
      if (reply === undefined) return "invalid";
      const commandId = CommandId.make(`bot-notification-reply:${digest(token, reply.id)}`);
      // The phone tries again when it hears nothing, and by then the question has its answer.
      if (reply.action !== "seen" && (yield* threads.hasReceipt(commandId))) return "accepted";
      const found = Object.entries(state.threads)
        .flatMap(([threadId, { sent }]) => sent.map((ask) => ({ threadId, ask })))
        .find(
          ({ threadId, ask }) =>
            !ask.several &&
            ask.keys.length === 1 &&
            timingSafeEqualBase64Url(tokenFor(threadId, ask.keys[0]!), token),
        );
      if (found === undefined) return "answered";
      const { ask } = found;
      const threadId = ThreadId.make(found.threadId);
      const shell = yield* projections.getThreadShell(threadId);
      if (shell === null || shell.archivedAt !== null || !isBotGroup(shell.group))
        return "answered";
      const main = yield* readMain(shell);
      const conversation = state.threads[threadId];
      if (!conversation || !Policy.takesAnswer(conversation, ask, main)) return "answered";
      const { page } = conversation;
      const isPage = page !== null && ask.keys.includes(page.key);
      const cleared = update((current) => ({
        ...current,
        onPhone: current.onPhone.map((shown) =>
          shown.id === ask.notificationId ? { ...shown, answered: true } : shown,
        ),
      }));
      if (reply.action === "seen") {
        if (isPage) yield* acknowledge(threadId, page.at);
        yield* cleared;
        return "accepted";
      }
      const text = reply.action === "reply" ? reply.text.trim() : ask.choices[reply.choice - 1];
      if (text === undefined || text === "") return "invalid";
      yield* cleared;
      const nowMs = yield* Clock.currentTimeMillis;
      const asked = openBotQuestions({ group: shell.group }).find(({ at }) =>
        ask.keys.includes(Policy.questionKey(at)),
      );
      const replyTo =
        asked === undefined ? undefined : yield* replyRoot(projections, threadId, asked.messageId);
      const deliver = threads.sendToThread({
        projectId: shell.projectId,
        threadId,
        commandId,
        messageId: MessageId.make(`message:${commandId}`),
        text: quotedAnswer(plainLine(ask.text, 300), text),
        attachments: [],
        mode: "auto",
        createdBy: "user",
        creationSource: "mobile",
        ...(replyTo === undefined ? {} : { chat: { replyTo } }),
      });
      // Any message from the person ends a page. This one answers something else, so the page
      // counts from after it, and goes on.
      yield* page === null || isPage
        ? deliver
        : reopenAfter(threadId, page.key, PAGE_HELD_MS).pipe(
            Effect.andThen(deliver),
            Effect.andThen(update((current) => Policy.reacted(current, threadId, nowMs))),
            Effect.ensuring(reopenAfter(threadId, page.key, 1)),
          );
      yield* notify;
      return "accepted";
    },
    (effect) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not deliver an answer from a notification", { cause }).pipe(
            Effect.as("failed" as const),
          ),
        ),
      ),
  );

  yield* forkParked(
    Stream.runForEach(engine.streamDomainEvents, (event) => {
      switch (event.type) {
        case "thread.created":
        case "thread.tags-updated":
          return isBotGroup(event.payload.group) || known.has(event.threadId)
            ? notify
            : Effect.void;
        // Also how a move to another machine ends, and a failed one leaves its questions here.
        case "thread.metadata-updated":
        case "thread.archived":
        case "thread.unarchived":
        case "thread.deleted":
        case "thread.settled":
        case "thread.unsettled":
        case "runtime-request.updated":
          return known.has(event.threadId) ? notify : Effect.void;
        case "message.updated":
          return event.payload.role === "user" && known.has(event.threadId) ? notify : Effect.void;
        default:
          return Effect.void;
      }
    }).pipe(
      Effect.catchCause((cause) => Effect.logWarning("Bot notification events failed", { cause })),
    ),
  );
  yield* forkParked(Stream.runForEach(settings.streamChanges, () => notify));
  yield* forkParked(run);

  return BotNotifications.of({ reportPresence, acknowledge, dismissQuestions, page, answer });
});

export const layer = Layer.effect(BotNotifications, make);
