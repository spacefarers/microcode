import { CommandId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Command } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";

import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import { forkParked } from "../serverActivation.ts";

// Microcode removed the old thread Archive: what users call Archive is Settle.

/** Older clients still send thread.archive and thread.unarchive; treat them as settle and unsettle. */
export const retireThreadArchiveCommand = (
  command: OrchestrationV2Command,
): OrchestrationV2Command => {
  switch (command.type) {
    case "thread.archive":
      return { type: "thread.settle", commandId: command.commandId, threadId: command.threadId };
    case "thread.unarchive":
      return {
        type: "thread.unsettle",
        commandId: command.commandId,
        threadId: command.threadId,
        reason: "user",
      };
    default:
      return command;
  }
};

/**
 * Moves every thread the old Archive holds into Archived (settled), keeping its archive time.
 * Unarchives all of them first so a side chat whose parent is archived can follow its parent.
 * Command ids are deterministic, and a converted thread is no longer archived, so restarts are safe.
 */
const convertArchivedThreads = Effect.gen(function* () {
  const orchestrator = yield* OrchestratorV2;
  const snapshot = yield* orchestrator.getShellSnapshot({ location: "archive" });
  const archived = snapshot.archivedThreads.flatMap((thread) =>
    thread.archivedAt === null ? [] : [{ id: thread.id, archivedAt: thread.archivedAt }],
  );
  if (archived.length === 0) return;
  yield* Effect.logInfo("converting archived threads to settled", { count: archived.length });
  // A parent's unarchive also unarchives its side chats, so theirs can fail as "not archived".
  yield* Effect.forEach(
    archived,
    ({ id }) =>
      orchestrator
        .dispatch({
          type: "thread.unarchive",
          commandId: CommandId.make(`microcode:retire-archive:unarchive:${id}`),
          threadId: id,
        })
        .pipe(Effect.ignore),
    { discard: true },
  );
  yield* Effect.forEach(
    archived,
    ({ id, archivedAt }) =>
      orchestrator
        .dispatch({
          type: "thread.settle",
          commandId: CommandId.make(`microcode:retire-archive:settle:${id}`),
          threadId: id,
          settledAt: archivedAt,
        })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("archived thread conversion failed", { threadId: id, cause }),
          ),
        ),
    { discard: true },
  );
}).pipe(
  Effect.catchCause((cause) => Effect.logWarning("archived thread conversion failed", { cause })),
  Effect.withSpan("microcode.retireThreadArchive.convert"),
);

/** Runs the conversion in the background so startup does not wait for it. */
export const sweepArchivedThreads = forkParked(convertArchivedThreads);
