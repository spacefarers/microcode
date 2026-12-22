import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as SqlClient from "effect/sql/SqlClient";

import { makeRunThreadCommand } from "./threadCommand.ts";

type Services = Parameters<typeof makeRunThreadCommand>[0];
type Thread = NonNullable<Effect.Success<ReturnType<Services["getThread"]>>>;

const FULL: Thread = {
  projectId: "project",
  worktreePath: "/work",
  runtimeMode: "full-access",
  interactionMode: "default",
};

it.effect("runs an agent's command only while its thread may run anything itself", () =>
  Effect.gen(function* () {
    let ran = 0;
    const attempt = (thread: Thread, maxRuntimeMode?: Services["maxRuntimeMode"]) =>
      makeRunThreadCommand({
        // Only a thread with no worktree asks the database for its folder.
        sql: (() => Effect.succeed([])) as unknown as SqlClient.SqlClient,
        processRunner: Option.some({
          run: () =>
            Effect.sync(() => {
              ran++;
              return { code: 0, stdout: "{}", stderr: "", stdoutTruncated: false, timedOut: false };
            }),
        } as unknown as Option.Option.Value<Services["processRunner"]>),
        getThread: () => Effect.succeed(thread),
        maxRuntimeMode,
      })(ThreadId.make("bot"), "true", { timeoutSeconds: 1, outputBytes: 10 });

    expect(Result.isSuccess(yield* attempt(FULL))).toBe(true);
    for (const refused of [
      yield* attempt({ ...FULL, runtimeMode: "auto" }),
      yield* attempt({ ...FULL, interactionMode: "plan" }),
      yield* attempt(FULL, "auto"),
    ])
      expect(Result.isFailure(refused) && refused.failure.kind).toBe("refused");
    expect(ran).toBe(1);
  }),
);
