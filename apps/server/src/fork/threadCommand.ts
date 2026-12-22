import type {
  OrchestrationV2LinkOrigin,
  ProviderInteractionMode,
  RuntimeMode,
  ThreadId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

import type * as ProcessRunner from "../processRunner.ts";
import type { AgentShellEnvironment } from "./agentShellEnvironment.ts";
import { projectCommandsForAgent } from "../workspace/TaskFolders.ts";

const encodeText = Schema.encodeSync(Schema.fromJsonString(Schema.String));
const jsonSpelling = (text: string) => encodeText(text).slice(1, -1);

export interface CommandOutput {
  /** What it printed, as it is: escapes may still hide a secret until it is parsed. */
  readonly text: string;
  /** Takes the secrets the command was given out of any text made from it. */
  readonly clean: (text: string) => string;
}

export interface CommandFailure {
  /** `refused` when the thread may not run commands this way, else the run itself went wrong. */
  readonly kind: "refused" | "failed";
  readonly message: string;
}

/**
 * Runs a command an agent wrote, for its thread, without a model. The server runs it itself,
 * outside the agent's sandbox and approvals, so only a thread with full access may, checked at
 * every run. Backs `wake_me` checks and the commands of Board pieces.
 */
export const makeRunThreadCommand = (services: {
  readonly sql: SqlClient.SqlClient;
  readonly processRunner: Option.Option<ProcessRunner.ProcessRunner["Service"]>;
  readonly getThread: (threadId: ThreadId) => Effect.Effect<{
    readonly projectId: string;
    readonly worktreePath: string | null;
    readonly runtimeMode: RuntimeMode;
    readonly interactionMode: ProviderInteractionMode;
    readonly linkOrigin?: OrchestrationV2LinkOrigin | undefined;
  } | null>;
  /** The administrator's limit; a thread recorded above it runs nothing. */
  readonly maxRuntimeMode: RuntimeMode | undefined;
  /** What the agent's own shell has in its folder; a command that cannot have it does not run. */
  readonly environmentOf?: (
    cwd: string,
    threadId: ThreadId,
  ) => Effect.Effect<AgentShellEnvironment, string>;
  /** Whether a thread in plan mode may run it too: a check only reads, and began before the plan. */
  readonly inPlanMode?: boolean;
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
    const as = services.inPlanMode ? { ...thread, interactionMode: "default" as const } : thread;
    if (projectCommandsForAgent(thread.linkOrigin, as, services.maxRuntimeMode) !== "permitted") {
      return Result.fail<CommandFailure>({
        kind: "refused",
        message: "It needs a thread with full access that is not in plan mode.",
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
    const resolved = yield* Effect.result(
      services.environmentOf?.(cwd, threadId) ?? Effect.succeed({ env: {}, secrets: [] }),
    );
    if (Result.isFailure(resolved)) return failed(resolved.failure);
    const { env, secrets } = resolved.success;
    // Exact values, since a password looks like nothing in particular, as they are and as JSON
    // spells them. The longest goes first, or a shorter one inside it would leave its ends.
    const spellings = [
      ...new Set(secrets.flatMap((secret) => [secret.trim(), jsonSpelling(secret.trim())])),
    ].toSorted((a, b) => b.length - a.length);
    const clean = (text: string) =>
      spellings.reduce((kept, spelling) => kept.replaceAll(spelling, "[redacted]"), text);
    const ran = yield* services.processRunner.value
      .run({
        command: (yield* HostProcess.isWindows) ? "cmd.exe" : "/bin/sh",
        args: [command],
        shell: true,
        cwd,
        ...(Object.keys(env).length === 0 ? {} : { env }),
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
      return failed(
        clean(`It exited with ${code ?? "no code"}. ${(stderr || stdout).trim()}`.trim()),
      );
    }
    if (stdoutTruncated) {
      return failed(`It printed over ${limits.outputBytes} bytes. Print only what matters.`);
    }
    return Result.succeed<CommandOutput>({ text: stdout.trim(), clean });
  });
