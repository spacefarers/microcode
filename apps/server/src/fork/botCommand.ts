import { NonNegativeInt, ThreadId } from "@t3tools/contracts";
import { botGroup } from "@t3tools/shared/fork/threadBots";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Argument, Command, Flag } from "effect/cli";

import { projectLocationFlags } from "../cli/config.ts";
import {
  jsonFlag,
  printJson,
  reportThreadErrors,
  ThreadUsageError,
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

export const botCommand = Command.make("bot").pipe(
  Command.withDescription("Keep an automation's threads out of your own thread list."),
  Command.withSubcommands([botAddCommand, botRemoveCommand]),
);
