import {
  isCompactionCommandMessage,
  type OrchestrationV2AppThread,
  type OrchestrationV2ProviderTurn,
  ThreadId,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";

/** Longest life of a provider's prompt cache, for providers that do not say when theirs ends. */
const CACHE_MAX_MS = 65 * 60_000;

const Switched = Schema.fromJsonString(Schema.Array(ThreadId));
const decodeSwitched = Schema.decodeEffect(Switched);
const encodeSwitched = Schema.encodeEffect(Switched);

/** When the prompt cache behind a bot's last request is surely gone. */
function cacheEndsAt(
  turn: Pick<OrchestrationV2ProviderTurn, "tokenUsage"> | undefined,
  lastRunEndedAt: DateTime.Utc | null | undefined,
): number {
  const usage = turn?.tokenUsage;
  if (usage?.promptCacheExpiresAt !== undefined) return Date.parse(usage.promptCacheExpiresAt);
  const lastUsed = Math.max(
    usage === undefined ? 0 : Date.parse(usage.updatedAt),
    lastRunEndedAt == null ? 0 : DateTime.toEpochMillis(lastRunEndedAt),
  );
  // Before the first turn there is nothing to lose.
  return lastUsed === 0 ? 0 : lastUsed + CACHE_MAX_MS;
}

/**
 * Which bots speak through `bot_send`. New tools and instructions change what a bot's prompt
 * begins with, and rereading a long conversation without its cache costs real money, so a bot
 * switches when that is lost anyway: before its first turn, after a compaction, or once its cache
 * ran out. It never switches back, and the choice survives a restart.
 */
export class BotChatMode extends Context.Service<
  BotChatMode,
  {
    /** Whether the bot has switched. Every request of its tools asks, so it reads nothing. */
    readonly isOn: (threadId: ThreadId) => boolean;
    /** Called as a turn starts, before its process does. */
    readonly atTurnStart: (
      thread: Pick<OrchestrationV2AppThread, "id" | "providerInstanceId">,
      /** It has no other way to speak, as the teammate has none. */
      always?: boolean,
    ) => Effect.Effect<boolean>;
  }
>()("t3/fork/botChatMode") {}

const make = Effect.gen(function* () {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(stateDir, "bot-chat-threads.json");
  const switched = new Set(
    yield* fs.readFileString(file).pipe(
      Effect.flatMap(decodeSwitched),
      Effect.orElseSucceed(() => []),
    ),
  );
  const saving = yield* Semaphore.make(1);

  const isFree = Effect.fnUntraced(function* (threadId: ThreadId) {
    const { providerTurns, providerSessions, runs } = yield* store.getThreadRecords(
      threadId,
      ["providerTurns", "providerSessions", "runs"],
      { latestRunLimit: 2, latestProviderTurnUsageOnly: true },
    );
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const done = runs.findLast((run) => run.completedAt !== null);
    const { messages } =
      done === undefined
        ? { messages: [] }
        : yield* store.getThreadRecords(threadId, ["messages"], {
            messageIds: [done.userMessageId],
          });
    const compacted = done?.status === "completed" && messages.some(isCompactionCommandMessage);
    if (now < cacheEndsAt(providerTurns.at(-1), done?.completedAt) && !compacted) return false;
    // Claude reopens its process for new instructions. Others keep the tools they listed at start.
    return providerSessions.every(
      ({ driver, status }) =>
        driver === "claudeAgent" || status === "stopped" || status === "error",
    );
  });

  return BotChatMode.of({
    isOn: (threadId) => switched.has(threadId),
    atTurnStart: Effect.fn("BotChatMode.atTurnStart")(
      function* ({ id }, always = false) {
        if (switched.has(id)) return true;
        if (!always && !(yield* isFree(id))) return false;
        // Saved first: a bot that switched and forgot would lose its cache again after a restart.
        yield* saving.withPermits(1)(
          encodeSwitched([...switched, id]).pipe(
            Effect.flatMap((contents) => writeFileStringAtomically({ filePath: file, contents })),
            Effect.andThen(Effect.sync(() => switched.add(id))),
          ),
        );
        return true;
      },
      (effect, { id }) =>
        effect.pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not switch a bot to its chat tools", {
              threadId: id,
              cause,
            }).pipe(Effect.as(false)),
          ),
        ),
    ),
  });
});

/** One instance for the whole server, since layers are shared by reference. */
export const layer = Layer.effect(BotChatMode, make).pipe(Layer.provide(ProjectionStore.layer));

/** Reads the mode for a service built where bots may not run, such as a test. */
export const readIsOn = Effect.serviceOption(BotChatMode).pipe(
  Effect.map(
    (mode) => (threadId: ThreadId | undefined) =>
      threadId !== undefined && Option.exists(mode, ({ isOn }) => isOn(threadId)),
  ),
);
