import type { ThreadId } from "@t3tools/contracts";
import { keepsBoardCard } from "@t3tools/shared/fork/threadBots";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";

/**
 * Has sessions list their tools again when a thread becomes or stops being a bot, since only bots
 * have the tool for a card. A session that listed them a moment too early would go without.
 */
export const announceCardTool = Effect.fn("CardToolNotice.announce")(function* (
  listToolsAgain: Effect.Effect<void>,
) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const had = new Map<ThreadId, boolean>();
  yield* forkParked(
    Stream.runForEach(threads.streamDomainEvents, (event) => {
      if (event.type !== "thread.tags-updated") return Effect.void;
      const has = keepsBoardCard(event.payload.group);
      if (had.get(event.threadId) === has) return Effect.void;
      had.set(event.threadId, has);
      return listToolsAgain;
    }).pipe(
      Effect.catchCause((cause) => Effect.logWarning("Card tool notices stopped", { cause })),
    ),
  );
});
