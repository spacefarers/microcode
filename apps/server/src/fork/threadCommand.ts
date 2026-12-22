import type { ThreadId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as SqlClient from "effect/sql/SqlClient";

import type * as ProcessRunner from "../processRunner.ts";

export interface CommandFailure {
  /** `refused` when the thread may not run commands this way, else the run itself went wrong. */
  readonly kind: "refused" | "failed";
  readonly message: string;
}

/**
 * Runs a command an agent wrote, for its thread, without a model. The server runs it itself,
 * outside the agent's sandbox and approvals, so only a thread with full access may, checked at
 * every run. Backs `wake_me` checks and Board widgets.
 */
export const makeRunThreadCommand = (services: {
  readonly sql: SqlClient.SqlClient;
  readonly processRunner: Option.Option<ProcessRunner.ProcessRunner["Service"]>;
  readonly getThread: (threadId: ThreadId) => Effect.Effect<{
    readonly projectId: string;
    readonly worktreePath: string | null;
    readonly runtimeMode: string;
  } | null>;
}) =>
  Effect.fn("ThreadCommand.run")(function* (
    threadId: ThreadId,
    command: string,
    limits: { readonly timeoutSeconds: number; readonly outputBytes: number },
  ) {
    const failed = (message: string) => Result.fail<CommandFailure>({ kind: "failed", message });
    if (Option.isNone(services.processRunner)) return failed("Commands cannot run on this server.");
    const thread = yield* services.getThread(threadId);
    if (thread === null) return failed("The thread is gone.");
    if (thread.runtimeMode !== "full-access") {
      return Result.fail<CommandFailure>({
        kind: "refused",
        message: "It needs a thread with full access.",
      });
    }
    const [project] = yield* services.sql<{ readonly workspace_root: string }>`
      SELECT workspace_root FROM projection_projects
      WHERE project_id = ${thread.projectId} AND deleted_at IS NULL
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.orElseSucceed(() => []),
    );
    const cwd = thread.worktreePath ?? project?.workspace_root;
    if (cwd === undefined) return failed("Could not find the project folder.");
    const ran = yield* services.processRunner.value
      .run({
        command: (yield* HostProcess.isWindows) ? "cmd.exe" : "/bin/sh",
        args: [command],
        shell: true,
        cwd,
        timeout: Duration.seconds(limits.timeoutSeconds),
        timeoutBehavior: "timedOutResult",
        maxOutputBytes: limits.outputBytes,
        outputMode: "truncate",
      })
      .pipe(Effect.result);
    if (Result.isFailure(ran)) return failed(`It could not start: ${ran.failure.message}`);
    const { code, stderr, stdout, stdoutTruncated, timedOut } = ran.success;
    if (timedOut) return failed(`It took longer than ${limits.timeoutSeconds} seconds.`);
    if (code !== 0) {
      return failed(`It exited with ${code ?? "no code"}. ${(stderr || stdout).trim()}`.trim());
    }
    if (stdoutTruncated) {
      return failed(`It printed over ${limits.outputBytes} bytes. Print only what matters.`);
    }
    return Result.succeed(stdout.trim());
  });
