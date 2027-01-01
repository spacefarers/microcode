import {
  CommandId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  THREAD_CUSTOM_INSTRUCTIONS_MAX_LENGTH,
  type ThreadGroup,
} from "@t3tools/contracts/orchestrationV2";
import { topOfPinnedRunOrderKey } from "@t3tools/shared/pinOrderKey";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as NodePath from "@effect/platform-node/NodePath";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { forkParked } from "../serverActivation.ts";

const MINI_MICHAEL_THREAD_ID = "e466d01b-0dd9-4bc0-aa22-2490ea5e0d4f";

const PRIMARY_COORDINATOR_RULES = [
  "You are Mini Michael, the primary coordinator thread.",
  "Keep this thread concise and responsive. Before starting new work, search existing threads with `t3_thread_search` / `t3_thread_list`.",
  "Delegate edits, experiments, research, and long tasks to focused threads with `t3_thread_launch` or `t3_thread_send` passing `notifyOnCompletion: true` so they report back when finished.",
  "For Slack and Instinct messages, follow `/home/ubuntu/slack-bot/RULES.md`.",
  'Keep these standing instructions concise and up to date via `t3_thread_update` (`action: "set_instructions"`) when durable preferences, owners, paths, or rules change.',
].join("\n");

function specialistCoordinatorRules(name: string): string {
  return [
    `You are the coordinator thread for ${name}.`,
    "Keep this thread concise. Search existing threads before duplicating work, and delegate heavy edits, experiments, or long runs to focused threads with `t3_thread_launch` or `t3_thread_send` passing `notifyOnCompletion: true`.",
    'Keep these standing instructions concise and up to date via `t3_thread_update` (`action: "set_instructions"`) when durable preferences, owners, paths, or rules change.',
  ].join("\n");
}

function stripBotNotesHeader(raw: string): string {
  return raw
    .split(/\r?\n/)
    .filter(
      (line) =>
        !line.startsWith("# Notes for ") &&
        !line.startsWith("Every thread this bot launches gets these first."),
    )
    .join("\n")
    .trim();
}

export function buildMigratedCustomInstructions(input: {
  readonly threadId: string;
  readonly group: ThreadGroup;
  readonly notesMarkdown: string;
}): string {
  const sections: string[] = [
    input.threadId === MINI_MICHAEL_THREAD_ID
      ? PRIMARY_COORDINATOR_RULES
      : specialistCoordinatorRules(input.group.name),
  ];
  const existing = input.group.instructions?.trim();
  if (existing) {
    sections.push(existing);
  }
  const notes = stripBotNotesHeader(input.notesMarkdown);
  if (notes) {
    sections.push(`## Migrated notes\n\n${notes}`);
  }
  const combined = sections.join("\n\n").trim();
  if (combined.length <= THREAD_CUSTOM_INSTRUCTIONS_MAX_LENGTH) return combined;
  return `${combined.slice(0, THREAD_CUSTOM_INSTRUCTIONS_MAX_LENGTH - 1).trimEnd()}…`;
}

/**
 * Migrates legacy bot main threads into pinned folder threads with `customInstructions`.
 * Leaves `group` intact as an ordinary folder and leaves `bot-notes/*.md` untouched as backup.
 * Idempotency is keyed on DB state and deterministic `CommandId` receipts, not a disk marker.
 */
const migrateBotsToThreads = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;

  const rows = yield* sql<{ readonly threadId: ThreadId }>`
    SELECT thread_id AS "threadId"
    FROM orchestration_v2_projection_threads
    WHERE deleted_at IS NULL
      AND archived_at IS NULL
      AND json_extract(payload_json, '$.group.bot') = 1
      AND COALESCE(json_extract(payload_json, '$.group.launched'), 0) != 1
      AND json_extract(payload_json, '$.customInstructions') IS NULL
  `;
  if (rows.length === 0) return;

  const ordered = [...rows].sort((a, b) =>
    a.threadId === MINI_MICHAEL_THREAD_ID
      ? -1
      : b.threadId === MINI_MICHAEL_THREAD_ID
        ? 1
        : a.threadId.localeCompare(b.threadId),
  );

  const existingIndex = yield* projections
    .listActiveShellIndex()
    .pipe(Effect.orElseSucceed(() => null));
  const pinnedKeys: Array<string | null | undefined> =
    existingIndex?.flatMap((entry) => (entry.pinnedAt == null ? [] : [entry.pinOrderKey])) ?? [];

  // Pin in reverse priority order so Mini Michael lands at the very top of Pinned.
  for (const { threadId } of [...ordered].reverse()) {
    const thread = yield* projections.getThread(threadId);
    if (
      thread === null ||
      thread.deletedAt !== null ||
      thread.archivedAt !== null ||
      thread.customInstructions !== undefined ||
      thread.group?.bot !== true ||
      thread.group.launched === true
    ) {
      continue;
    }

    const instructionsCommandId = CommandId.make(
      `microcode:migrate-bots:instructions:${thread.id}`,
    );
    const alreadyMigrated = yield* sql<{ readonly commandId: string }>`
      SELECT command_id AS "commandId"
      FROM orchestration_v2_command_receipts
      WHERE command_id = ${instructionsCommandId}
      LIMIT 1
    `.pipe(
      Effect.map((found) => found.length > 0),
      Effect.orElseSucceed(() => false),
    );
    if (alreadyMigrated) continue;

    const notesPath = path.join(
      stateDir,
      "bot-notes",
      `${thread.group.id.replaceAll(/[^\w.-]/g, "_")}.md`,
    );
    const notesMarkdown = yield* fs.readFileString(notesPath).pipe(Effect.orElseSucceed(() => ""));
    const customInstructions = buildMigratedCustomInstructions({
      threadId: thread.id,
      group: thread.group,
      notesMarkdown,
    });

    yield* orchestrator
      .dispatch({
        type: "thread.metadata.update",
        commandId: instructionsCommandId,
        threadId: thread.id,
        customInstructions,
        customInstructionsUpdatedBy: "user",
      })
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not migrate bot instructions", { threadId: thread.id, cause }),
        ),
      );

    if (thread.pinnedAt == null) {
      const orderKey = topOfPinnedRunOrderKey(pinnedKeys) ?? undefined;
      if (orderKey !== undefined) pinnedKeys.push(orderKey);
      yield* orchestrator
        .dispatch({
          type: "thread.pin",
          commandId: CommandId.make(`microcode:migrate-bots:pin:${thread.id}`),
          threadId: thread.id,
          ...(orderKey === undefined ? {} : { orderKey }),
        })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not pin migrated bot thread", { threadId: thread.id, cause }),
          ),
        );
    }
  }
}).pipe(
  Effect.provide(NodePath.layer),
  Effect.catchCause((cause) => Effect.logWarning("Bot-to-thread migration failed", { cause })),
  Effect.withSpan("microcode.migrateBotsToThreads"),
);

export const layer = Layer.effectDiscard(forkParked(migrateBotsToThreads));
