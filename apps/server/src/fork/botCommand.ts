import {
  AttachmentCreateUploadUrlResult,
  BotMirrorInput,
  BotMirrorResult,
  NonNegativeInt,
  ThreadId,
} from "@t3tools/contracts";
import { botGroup } from "@t3tools/shared/fork/threadBots";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Argument, Command, Flag } from "effect/cli";
import { FetchHttpClient, HttpBody, HttpClient, HttpClientRequest } from "effect/http";

import { projectLocationFlags } from "../cli/config.ts";
import {
  answerPendingQuestion,
  finishRun,
  jsonFlag,
  printJson,
  readMessageArgument,
  type ThreadTools,
  reportThreadErrors,
  threadIsIdle,
  ThreadUsageError,
  waitFlag,
  withThreadTools,
} from "../cli/thread.ts";

const Changed = Schema.Struct({ sequence: NonNegativeInt });
const threadArgument = Argument.String("thread").pipe(
  Argument.withSchema(ThreadId),
  Argument.withDescription("Thread id."),
);

const botAddCommand = Command.make("add", {
  ...projectLocationFlags,
  thread: threadArgument,
  name: Argument.String("name").pipe(
    Argument.withDescription("The bot's name. Threads added under one name share one bot."),
  ),
  emoji: Flag.String("emoji").pipe(
    Flag.withDescription("An emoji shown beside the name."),
    Flag.optional,
  ),
  instructions: Flag.String("instructions").pipe(
    Flag.withDescription("What the bot is for. Without it, a bot keeps what it has."),
    Flag.optional,
  ),
  json: jsonFlag,
}).pipe(
  Command.withDescription(
    "List a thread, and every thread it launches from now on, under a bot instead of among your own.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const named = botGroup(
        flags.name,
        Option.getOrUndefined(
          Option.map(flags.emoji, (emoji) => ({ kind: "emoji" as const, emoji })),
        ),
      );
      if (named === null) return yield* new ThreadUsageError({ detail: "The bot needs a name." });
      const instructions = Option.getOrUndefined(flags.instructions)?.trim();
      const group = { ...named, ...(instructions ? { instructions } : {}) };
      yield* withThreadTools(flags, (tools) =>
        tools.call("t3_thread_group", { threadId: flags.thread, action: "group", group }, Changed),
      );
      yield* flags.json
        ? printJson({ threadId: flags.thread, bot: group })
        : Console.log(`Listed under ${group.name}.`);
    }).pipe(reportThreadErrors),
  ),
);

const botRemoveCommand = Command.make("remove", {
  ...projectLocationFlags,
  thread: threadArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List a bot's thread among your own again."),
  Command.withHandler((flags) =>
    withThreadTools(flags, (tools) =>
      tools.call("t3_thread_group", { threadId: flags.thread, action: "ungroup" }, Changed),
    ).pipe(
      Effect.andThen(
        flags.json
          ? printJson({ threadId: flags.thread, bot: null })
          : Console.log("Listed among your threads."),
      ),
      reportThreadErrors,
    ),
  ),
);

const MirroredFile = Schema.Struct({
  path: Schema.String,
  mimeType: Schema.String,
  name: Schema.optional(Schema.String),
});
const MirroredLine = Schema.Struct({
  ...BotMirrorInput.fields,
  files: Schema.optional(Schema.Array(MirroredFile)),
});
const decodeMirrored = Schema.decodeUnknownEffect(Schema.fromJsonString(MirroredLine));

/** Uploads a file on this machine for the message it came with. */
const uploadFile = Effect.fn("cli.bot.uploadFile")(function* (
  tools: ThreadTools,
  { path, mimeType, name }: typeof MirroredFile.Type,
) {
  const failed = (cause: unknown) =>
    new ThreadUsageError({ detail: `The file ${path} could not be sent.`, cause });
  const bytes = yield* (yield* FileSystem.FileSystem).readFile(path).pipe(Effect.mapError(failed));
  const upload = {
    type: /^image\//i.test(mimeType) ? ("image" as const) : ("file" as const),
    name: name ?? (yield* Path.Path).basename(path),
    mimeType,
    sizeBytes: bytes.byteLength,
  };
  const prepared = yield* tools.call(
    "t3_attachment_prepare_upload",
    { upload },
    Schema.Struct({ ...AttachmentCreateUploadUrlResult.fields, uploadUrl: Schema.String }),
  );
  const { status } = yield* (yield* HttpClient.HttpClient)
    .execute(
      HttpClientRequest.post(prepared.uploadUrl).pipe(
        HttpClientRequest.setBody(HttpBody.uint8Array(bytes, mimeType)),
      ),
    )
    .pipe(Effect.mapError(failed));
  if (status !== 204) return yield* failed(`HTTP ${status}`);
  return { ...upload, id: prepared.attachmentId };
});

const botMirrorCommand = Command.make("mirror", {
  ...projectLocationFlags,
  messages: Argument.String("messages").pipe(
    Argument.withDescription(
      "One JSON object for each message, each on a line of its own, or - to read them from stdin.",
    ),
  ),
  wait: waitFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription(
    [
      "Show messages from another app in a bot's conversation, for bridges and scripts.",
      'Each is {"threadId", "op": "upsert" | "delete", "bridge", "outsideThread", "outsideMessage", "app", "text"}.',
      'Also "author": "owner" (default), "bot" or "person" with "authorName"; "place" in that app and "url" to open it there; "at", when it was written.',
      "The outside ids name a message, so sending it again changes nothing and new text edits it.",
      'Messages of one outside thread share a reply thread, unless "conversation" is "direct".',
      '"deliver": true also gives the message to the bot as a turn, with "agentText" in place of "text" when the bot needs a header.',
      '"files": [{"path", "mimeType", "name"}] are shown with it. "read": true keeps an old message from showing as new.',
      '"head": true marks the first message of an outside thread, so it leads the thread whenever it comes.',
      '"existingMessageId" describes a message that is here already, so an old one shows as "text".',
    ].join(" "),
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const lines = (yield* readMessageArgument(flags.messages))
        .split("\n")
        .filter((line) => line.trim() !== "");
      const mirrored = yield* Effect.forEach(lines, (line, index) =>
        decodeMirrored(line).pipe(
          Effect.mapError(
            (cause) =>
              new ThreadUsageError({ detail: `Message ${index + 1}: ${cause.message}`, cause }),
          ),
        ),
      );
      if (flags.wait && mirrored.length !== 1)
        return yield* new ThreadUsageError({ detail: "--wait takes one message." });
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.mirror")(function* (tools) {
          for (const { files, ...line } of mirrored) {
            const input = {
              ...line,
              ...(files === undefined
                ? {}
                : { attachments: yield* Effect.forEach(files, (file) => uploadFile(tools, file)) }),
            };
            const { threadId } = input;
            const text = input.agentText ?? input.text ?? "";
            const followWakes = flags.wait ? yield* threadIsIdle(tools, threadId) : false;
            // As `thread send` does: a bot stopped at a question gets the message as its answer.
            const answered =
              input.deliver === true &&
              (yield* answerPendingQuestion(tools, threadId, text)) !== null;
            const { deliver: _, agentText: __, ...shown } = input;
            const result = yield* tools.call(
              "bot_mirror",
              answered ? shown : input,
              BotMirrorResult,
            );
            if (flags.wait && result.runId !== undefined)
              return yield* finishRun(tools, {
                threadId,
                runId: result.runId,
                json: flags.json,
                followWakes,
                delivery: "queued",
              });
            yield* flags.json
              ? printJson(result)
              : Console.log(`${result.outcome} ${result.messageId}`);
          }
        }),
      );
    }).pipe(Effect.provide(FetchHttpClient.layer), reportThreadErrors),
  ),
);

export const botCommand = Command.make("bot").pipe(
  Command.withDescription("Keep an automation's threads out of your own thread list."),
  Command.withSubcommands([botAddCommand, botRemoveCommand, botMirrorCommand]),
);
