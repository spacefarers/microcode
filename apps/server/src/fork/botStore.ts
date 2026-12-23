import type { ThreadId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";

/** A quiet change is saved this often, so a restart loses at most this much of its age. */
const SAVE_QUIET_MS = 60_000;

interface Item {
  readonly threadId: ThreadId;
  readonly name: string;
  readonly createdAt: string;
}
type Target = Pick<Item, "threadId" | "name">;
export const itemId = ({ threadId, name }: Target) => `${threadId}\n${name}`;

const decodeFile = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ items: Schema.Array(Schema.Unknown) })),
);

/**
 * Named things bots own, such as the pieces of their cards. One file per bot, beside its notes: the
 * files are small, and the map is what everything reads.
 */
export const makeBotStore = Effect.fn("BotStore.make")(function* <T extends Item, E>(options: {
  readonly folder: string;
  readonly schema: Schema.Codec<T, E>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  type Items = ReadonlyMap<string, T>;
  // Only the news that something changed: each subscriber works out what it lacks.
  const changes = yield* PubSub.sliding<void>(1);
  const writes = yield* Semaphore.make(1);
  const directory = path.join(stateDir, options.folder);
  const decodeItem = Schema.decodeUnknownOption(options.schema);
  const encodeItems = Schema.encodeEffect(
    Schema.fromJsonString(Schema.Struct({ items: Schema.Array(options.schema) })),
  );
  let items: Items | null = null;
  const savedAt = new Map<ThreadId, number>();

  const ofThread = (all: Items, threadId: ThreadId) =>
    [...all.values()]
      .filter((item) => item.threadId === threadId)
      .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));

  const load = writes.withPermit(
    Effect.gen(function* () {
      if (items !== null) return items;
      const names = yield* fs.readDirectory(directory).pipe(Effect.orElseSucceed(() => []));
      const loaded = new Map<string, T>();
      for (const name of names) {
        if (!name.endsWith(".json")) continue;
        const file = path.join(directory, name);
        const saved = yield* fs.readFileString(file).pipe(
          Effect.map(decodeFile),
          Effect.orElseSucceed(() => Option.none()),
        );
        const read = Option.match(saved, {
          onNone: () => [],
          onSome: (content) => content.items.map((item) => decodeItem(item)),
        });
        if (Option.isNone(saved) || read.some(Option.isNone)) {
          // The next save writes over the file, so what this version cannot read is kept beside it.
          yield* Effect.logWarning("Some of what a bot keeps could not be read", { file });
          yield* fs.copyFile(file, `${file}.unreadable`).pipe(Effect.ignore);
        }
        for (const item of read)
          if (Option.isSome(item)) loaded.set(itemId(item.value), item.value);
      }
      items = loaded;
      return loaded;
    }),
  );

  const saveFile = Effect.fn("BotStore.saveFile")(function* (threadId: ThreadId) {
    const file = path.join(directory, `${encodeURIComponent(threadId)}.json`);
    const mine = ofThread(items ?? new Map(), threadId);
    savedAt.set(threadId, yield* Clock.currentTimeMillis);
    if (mine.length === 0) return yield* fs.remove(file, { force: true });
    yield* fs.makeDirectory(directory, { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    // For this user alone, like the database beside it.
    yield* fs.writeFileString(temporary, yield* encodeItems({ items: mine }), { mode: 0o600 });
    yield* fs.rename(temporary, file);
  });

  /**
   * Changes the map at once, then the file. `next` sees the item as it is by then, and answers null
   * to remove it or undefined to leave it.
   */
  const change = Effect.fn("BotStore.change")(function* (
    target: Target,
    next: (current: T | undefined, all: Items) => T | null | undefined,
    how?: { readonly quiet?: boolean },
  ) {
    const all = items ?? (yield* load);
    const id = itemId(target);
    const after = next(all.get(id), all);
    if (after === undefined) return;
    const copy = new Map(all);
    if (after === null) copy.delete(id);
    else copy.set(id, after);
    items = copy;
    yield* PubSub.publish(changes, undefined);
    const nowMs = yield* Clock.currentTimeMillis;
    if (how?.quiet && nowMs - (savedAt.get(target.threadId) ?? 0) < SAVE_QUIET_MS) return;
    yield* writes.withPermit(saveFile(target.threadId));
  }, Effect.uninterruptible);

  /** What a deleted bot kept goes with it. */
  const dropOrphans = Effect.gen(function* () {
    const all = yield* load;
    for (const threadId of new Set([...all.values()].map((item) => item.threadId))) {
      if ((yield* projections.getThreadShell(threadId)) !== null) continue;
      for (const item of ofThread(all, threadId)) yield* change(item, () => null);
    }
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("What deleted bots kept could not be dropped", { cause }),
    ),
  );

  return { directory, load, ofThread, change, changes, dropOrphans };
});
