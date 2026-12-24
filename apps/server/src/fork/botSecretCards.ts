import {
  CommandId,
  MessageId,
  SECRET_REQUEST_UNSAVED_NOTE,
  type BotQuestion,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2TurnItem,
  type OrchestratorMcpRequestSecretResult,
  type ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import type * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import { cardIsAnswered, cardIsOpen } from "./secretCardNotes.ts";
import { answerPlace } from "./botChatPlaces.ts";
import { changeQuestions, tellOnce, wasTold, without } from "./botQuestions.ts";

// One conversation carries everything people and other threads send a bot, so its `request_secret`
// must not hold a turn open. The call returns with the card open, and the answer wakes the bot. The
// card's turn item is the truth. The bot's list of open questions carries a copy, which every
// client shows, and keeps it until the bot was told, so a restart in between loses no answer.

const DAY_MS = 24 * 3_600_000;
/** As long as a saved secret is kept. After that nobody is about to answer it. */
const OPEN_MS = DAY_MS;

type SecretCard = Extract<OrchestrationV2TurnItem, { readonly type: "secret_request" }>;
type Threads = Pick<
  ThreadManagementService.ThreadManagementServiceShape,
  "dispatch" | "getThreadShell" | "getThreadRecords"
>;

const cardsOf = (threads: Threads, threadId: ThreadId) =>
  threads
    .getThreadRecords(threadId, ["turnItems"], {
      turnItemTypes: ["secret_request"],
      messageRoles: [],
    })
    .pipe(
      Effect.map(({ turnItems }) =>
        turnItems.filter(
          (item): item is SecretCard => item.type === "secret_request" && item.outlivesRun === true,
        ),
      ),
    );

const shows = ({ messageId }: BotQuestion, { id }: Pick<SecretCard, "id">) =>
  messageId === MessageId.make(id);

const openedAt = (card: SecretCard) => card.startedAt ?? card.updatedAt;

function questionOf(card: SecretCard, questions: readonly BotQuestion[]): BotQuestion {
  // `at` names a question, and two cards may open in the same millisecond.
  let at = openedAt(card);
  while (questions.some((one) => one.at === DateTime.formatIso(at)))
    at = DateTime.add(at, { milliseconds: 1 });
  const { label, reason, url, placeholder, delivery, fields } = card;
  return {
    at: DateTime.formatIso(at),
    messageId: MessageId.make(card.id),
    text: `Secret card: ${label}`,
    card: {
      label,
      reason,
      ...(url === undefined ? {} : { url }),
      ...(placeholder === undefined ? {} : { placeholder }),
      ...(delivery === undefined ? {} : { delivery }),
      ...(fields === undefined ? {} : { fields: [...fields] }),
    },
  };
}

// Cards are read and listed as one step, so a slower one cannot list a card that just closed.
const listing = Semaphore.makeUnsafe(1);

/** Puts every open card on the bot's list and takes the `closed` ones off. */
const listCards = Effect.fn("BotSecretCards.list")(function* (
  threads: Threads,
  threadId: ThreadId,
  closed: ReadonlySet<string> = new Set(),
) {
  const open = (yield* cardsOf(threads, threadId)).filter(
    ({ secretStatus }) => secretStatus === "pending",
  );
  return yield* changeQuestions(threads, threadId, (questions) => {
    const left = without(questions, ({ messageId }) => closed.has(messageId));
    const missing = open.filter((card) => !left.some((one) => shows(one, card)));
    if (missing.length === 0) return left;
    const listed = [...left];
    for (const card of missing) listed.push(questionOf(card, listed));
    return listed;
  });
}, listing.withPermits(1));

/** Its label names a secret for the person, and a bot may word the rest anew each time it asks. */
const asks = ({ label, delivery }: Pick<SecretCard, "label" | "delivery">) =>
  `${delivery ?? ""} ${label.trim().toLowerCase()}`;

// Two calls at once for the same secret must not both find no card.
const opening = Semaphore.makeUnsafe(1);

/**
 * Opens a card without waiting for its answer. Asked again while it is open, or before the bot has
 * read the answer, it stays the one card.
 */
export const openSecretCard = Effect.fn("BotSecretCards.open")(function* <E, R>(
  threads: Threads,
  threadId: ThreadId,
  run: Pick<OrchestrationV2Run, "requestedAt">,
  card: Pick<SecretCard, "id" | "label" | "delivery">,
  record: Effect.Effect<unknown, E, R>,
) {
  const same = (yield* cardsOf(threads, threadId)).filter(
    (other) => other.id === card.id || asks(other) === asks(card),
  );
  const unread = same.some(
    ({ secretStatus, completedAt }) =>
      (secretStatus === "saved" || secretStatus === "declined") &&
      completedAt !== null &&
      DateTime.isGreaterThan(completedAt, run.requestedAt),
  );
  const own = same.find(({ id }) => id === card.id);
  const known = same.find(({ secretStatus }) => secretStatus === "pending");
  if (known === undefined && unread) return cardIsAnswered();
  if (known === undefined && own !== undefined)
    return {
      status: "cancelled",
      note: SECRET_REQUEST_UNSAVED_NOTE.cancelled,
    } satisfies OrchestratorMcpRequestSecretResult;
  if (known === undefined) yield* record;
  const shown = known ?? card;
  const listed = yield* listCards(threads, threadId).pipe(
    // The card itself is open. The next sweep lists it.
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not list a bot's secret card", { threadId, cause }).pipe(
        Effect.as<readonly BotQuestion[]>([]),
      ),
    ),
  );
  const at = listed.find((question) => shows(question, shown))?.at;
  return cardIsOpen(at ?? shown.id, known?.reason);
}, opening.withPermits(1));

const recordCard = (threads: Threads, card: SecretCard, status: "declined" | "cancelled") =>
  card.runId === null || card.nodeId === null
    ? Effect.void
    : threads
        .dispatch({
          type: "secret_request.record",
          commandId: CommandId.make(`secret-card:${card.id}:${status}`),
          threadId: card.threadId,
          runId: card.runId,
          nodeId: card.nodeId,
          turnItemId: card.id,
          label: card.label,
          reason: card.reason,
          ...(card.url === undefined ? {} : { url: card.url }),
          ...(card.placeholder === undefined ? {} : { placeholder: card.placeholder }),
          ...(card.delivery === undefined ? {} : { delivery: card.delivery }),
          ...(card.fields === undefined ? {} : { fields: card.fields }),
          secretStatus: status,
        })
        .pipe(Effect.asVoid);

/** Closes those of the bot's open `questions` that are cards. An answer that came first stands. */
export const closeSecretCards = Effect.fn("BotSecretCards.close")(function* (
  threads: Threads,
  threadId: ThreadId,
  questions: readonly BotQuestion[],
  /** The user declined them, which the bot is told, or the bot withdrew them itself. */
  status: "declined" | "cancelled",
) {
  const ids = new Set<string>(
    questions.flatMap(({ card, messageId }) => (card === undefined ? [] : [messageId])),
  );
  if (ids.size === 0) return;
  for (const card of yield* cardsOf(threads, threadId))
    if (ids.has(card.id) && card.secretStatus === "pending")
      yield* recordCard(threads, card, status);
});

type Outcome = "saved" | "declined" | "expired";

const SUMMARY: Record<Outcome, string> = {
  saved: "Secret saved",
  declined: "Secret declined",
  expired: "Secret card expired",
};

/** Where the bot finds the secret. The value itself is never in what it reads. */
const whereSaved = Effect.fnUntraced(function* (card: SecretCard) {
  const secrets = yield* SecretRequests.SecretRequests;
  const saved = { threadId: card.threadId, turnItemId: card.id };
  if (card.delivery !== "file") {
    const savedAt = DateTime.toEpochMillis(card.completedAt ?? card.updatedAt);
    // An expired one stays readable until it is swept, but nothing takes it any more.
    if ((yield* Clock.currentTimeMillis) - savedAt >= DAY_MS) return null;
    const ref = yield* secrets.savedRef(saved);
    return Option.isSome(ref)
      ? `Pass this one-use secretRef to the tool that takes one: ${ref.value}`
      : null;
  }
  const files = yield* secrets.saveToFile(saved).pipe(
    Effect.catchIf(
      ({ reason }) => reason === "ref_expired" || reason === "ref_unavailable",
      () => Effect.succeed(null),
    ),
  );
  return files === null
    ? null
    : [
        "file" in files
          ? `It is in this private file: ${files.file}`
          : `Each value is in a private file of its own:\n${Object.entries(files.files)
              .map(([name, file]) => `- ${name}: ${file}`)
              .join("\n")}`,
        "Read it inside the command that needs it and never print it. A thread you brief can use the path too. It is deleted after 24 hours.",
      ].join("\n\n");
});

const tell = Effect.fn("BotSecretCards.tell")(function* (
  threads: Threads,
  card: SecretCard,
  outcome: Outcome,
) {
  const { threadId } = card;
  const shell = yield* threads.getThreadShell(threadId);
  if (shell === null || shell.handoff?.state === "departed") return;
  // A message brings back a bot the person archived, which only a secret they just gave is worth.
  if (outcome !== "saved" && shell.settledOverride === "settled") return;
  const messageId = MessageId.make(`message:bot-secret-card:${outcome}:${card.id}`);
  if (yield* wasTold(threads, threadId, messageId)) return;
  const asked = `the secret you asked for, "${card.label}" (${card.reason})`;
  const where = outcome === "saved" ? yield* whereSaved(card) : null;
  const replyTo =
    card.runId === null
      ? undefined
      : yield* answerPlace(threads, threadId, card.runId, card.ordinal);
  yield* tellOnce(threads, {
    type: "message.dispatch",
    commandId: CommandId.make(`server:bot-secret-card:${outcome}:${card.id}`),
    threadId,
    messageId,
    text:
      outcome === "declined"
        ? `The user declined to give you ${asked}. Don't ask for it in chat or another way. Go on without it, or say in one line what stays blocked.`
        : outcome === "expired"
          ? `Nobody gave you ${asked} within a day, so its card closed. Open a new one with \`request_secret\` only if the work still needs it. End your turn without a message unless the user must know something.`
          : where === null
            ? `The user saved ${asked}, but it can no longer be read. Open a new card with \`request_secret\` if you still need it.`
            : `The user saved ${asked}. ${where}\n\nNow go on with the work that waited for it.`,
    ...(replyTo === undefined ? {} : { chat: { replyTo } }),
    notification: {
      source: { kind: "system" },
      outcome: outcome === "saved" ? "completed" : "cancelled",
      summary: SUMMARY[outcome],
    },
    attachments: [],
    dispatchMode: { type: "queue_after_active" },
    createdBy: "agent",
    creationSource: "server",
  });
});

/** Tells the bot how a card ended, then takes it off the list. Told twice, it hears it once. */
const settle = Effect.fn("BotSecretCards.settle")(
  function* (threads: Threads, card: SecretCard) {
    if (card.secretStatus === "pending") return;
    if (card.secretStatus !== "cancelled") yield* tell(threads, card, card.secretStatus);
    yield* listCards(threads, card.threadId, new Set([card.id]));
  },
  (effect, _threads, card) =>
    effect.pipe(
      // It stays on the list, so the next sweep tries again.
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not tell a bot how its secret card ended", {
          threadId: card.threadId,
          cause,
        }),
      ),
    ),
);

/** Passes an answer on as it is recorded. */
export const settleSecretCard = (threads: Threads, event: OrchestrationV2DomainEvent) =>
  event.type === "turn-item.updated" &&
  event.payload.type === "secret_request" &&
  event.payload.outlivesRun === true
    ? // Not awaited: a slow one must not hold up the others.
      Effect.asVoid(Effect.forkChild(settle(threads, event.payload)))
    : Effect.void;

/** Closes cards nobody answered in time, and catches up on what a restart or an error cut off. */
export const sweepSecretCards = Effect.fn("BotSecretCards.sweep")(function* (
  threads: Threads,
  active: ReadonlyArray<Pick<OrchestrationV2ThreadShell, "id" | "group">>,
  nowMs: number,
) {
  const sql = yield* SqlClient.SqlClient;
  // Reads only live items, so most sweeps end here without going through a conversation.
  const open = yield* sql<{ readonly threadId: ThreadId }>`
    SELECT DISTINCT thread_id AS "threadId" FROM orchestration_v2_projection_turn_items
      INDEXED BY orchestration_v2_projection_turn_items_active_run_idx
    WHERE status IN ('pending', 'running', 'waiting')
      AND type = 'secret_request' AND json_extract(payload_json, '$.outlivesRun') = 1
  `;
  const waiting = new Set(open.map(({ threadId }) => threadId));
  for (const { id, group } of active) {
    const listed = (group?.questions ?? []).filter(({ card }) => card !== undefined);
    if (listed.length === 0 && !waiting.has(id)) continue;
    yield* sweepThread(threads, id, listed, nowMs).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not go through a bot's secret cards", { threadId: id, cause }),
      ),
    );
  }
});

const sweepThread = Effect.fnUntraced(function* (
  threads: Threads,
  threadId: ThreadId,
  listed: ReadonlyArray<BotQuestion>,
  nowMs: number,
) {
  const cards = yield* cardsOf(threads, threadId);
  for (const card of cards) {
    if (card.secretStatus !== "pending") continue;
    if (nowMs < DateTime.toEpochMillis(openedAt(card)) + OPEN_MS) continue;
    // Told first: a card that closed untold would leave the bot waiting for good.
    yield* tell(threads, card, "expired");
    yield* recordCard(threads, card, "cancelled");
  }
  const unknown = new Set<string>();
  for (const question of listed) {
    const card = cards.find((candidate) => shows(question, candidate));
    // A thread started beside the bot's copies its list, but not its cards.
    if (card === undefined) unknown.add(question.messageId);
    else yield* settle(threads, card);
  }
  yield* listCards(threads, threadId, unknown);
});
