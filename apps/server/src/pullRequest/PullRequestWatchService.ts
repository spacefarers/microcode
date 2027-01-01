import { CommandId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  PullRequestChecksState,
  PullRequestUnavailableError,
} from "@t3tools/contracts/pullRequest";
import {
  hasPendingDeployTargets, // microcode
  pendingDeployTargetNames, // microcode
  type PullRequestDeployTargetInput, // microcode
  type PullRequestDeployTargetWatch, // microcode
} from "@t3tools/contracts/pullRequestDeployWatch";
import type { PullRequestWatchUntil } from "@t3tools/contracts/threadPullRequest";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option"; // microcode
import * as Result from "effect/Result"; // microcode
import * as Schema from "effect/Schema";

import { pullRequestWatchUntilOf, resolveDeployTargets } from "../fork/pullRequestDeployWatch.ts"; // microcode
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as T3ProjectFileLoader from "../project/T3ProjectFileLoader.ts"; // microcode
import * as PullRequestService from "./PullRequestService.ts";
import {
  namesPullRequest,
  resolveBranchTarget,
  resolveTarget,
  type PullRequestBranchHasNoneError,
  type PullRequestTarget,
  type PullRequestTargetError,
  type ResolvedTarget,
} from "./pullRequestTarget.ts";
import { sourceControlDefinitions } from "../sourceControl/sourceControlDefinitions.ts";
import {
  threadPullRequestKeyOf,
  threadPullRequestKeysEqual,
  threadPullRequestsOf,
} from "../sourceControl/threadPullRequests.ts";

export class PullRequestWatchFailedError extends Schema.TaggedError<PullRequestWatchFailedError>()(
  "PullRequestWatchFailedError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not change whether the pull request is watched.";
  }
}

export class PullRequestWatchFromSubagentError extends Schema.TaggedError<PullRequestWatchFromSubagentError>()(
  "PullRequestWatchFromSubagentError",
  {},
) {
  override get message(): string {
    return "This thread is a subagent, so it cannot watch pull requests. Its parent thread owns the pull request: finish your task and report back instead.";
  }
}

export class PullRequestWatchThreadNotFoundError extends Schema.TaggedError<PullRequestWatchThreadNotFoundError>()(
  "PullRequestWatchThreadNotFoundError",
  { threadId: ThreadId },
) {
  override get message(): string {
    return `Thread ${this.threadId} was not found.`;
  }
}

// microcode: validation error for invalid/missing deploy target config or unsupported host
export class PullRequestWatchDeployConfigError extends Schema.TaggedError<PullRequestWatchDeployConfigError>()(
  "PullRequestWatchDeployConfigError",
  { detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }
}

export class PullRequestWatchService extends Context.Service<
  PullRequestWatchService,
  {
    readonly setWatching: (input: {
      readonly threadId: ThreadId;
      /** Default: the PR of the thread's branch. */
      readonly target: PullRequestTarget;
      readonly watching: boolean;
      readonly until?: PullRequestWatchUntil | undefined;
      readonly deployTargets?: ReadonlyArray<PullRequestDeployTargetInput> | undefined; // microcode
    }) => Effect.Effect<
      ResolvedTarget & {
        readonly watching: boolean;
        readonly wasWatching: boolean;
        /** Set when the PR already ended, so no watch was registered. */
        readonly state?: "merged" | "closed";
        /** CI as the start read saw it. Checks that already passed never wake the watch. */
        readonly checksState?: PullRequestChecksState;
        /** Pending post-merge deploy target names being watched. */
        readonly deployTargets?: ReadonlyArray<string>; // microcode
        /** Set when a stop leaves the thread snoozed, so it does not return to the inbox yet. */
        readonly snoozedUntil?: string;
      },
      | PullRequestWatchFailedError
      | PullRequestWatchFromSubagentError
      | PullRequestWatchThreadNotFoundError
      | PullRequestWatchDeployConfigError // microcode
      | PullRequestTargetError
      | PullRequestBranchHasNoneError
      | PullRequestUnavailableError
    >;
  }
>()("t3/pullRequest/PullRequestWatchService") {}

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const pullRequests = yield* PullRequestService.PullRequestService;
  const projectFiles = yield* T3ProjectFileLoader.T3ProjectFileLoader; // microcode
  const random = yield* SecureRandom.SecureRandom;
  // Calls are ordered as they arrive. A start must not register its watch after a later stop
  // for the same thread and pull request, or it would undo a stop that already returned.
  let lastCall = 0;
  const inFlight = new Set<number>();
  const stoppedBy = new Map<string, number>();
  // Only a service stop that ended the exact watch a concurrent start saw can authorize its restart.
  const lastStop = new Map<
    string,
    { readonly call: number; readonly through: number; readonly endedStartedAt: string }
  >();
  const dispatchLocks = yield* KeyedLock.make<string>();

  const requireThread = Effect.fn("PullRequestWatchService.requireThread")(function* (
    threadId: ThreadId,
  ) {
    const thread = yield* engine
      .getThreadShell(threadId)
      .pipe(Effect.mapError((cause) => new PullRequestWatchFailedError({ cause })));
    if (thread === null || thread.deletedAt !== null) {
      return yield* new PullRequestWatchThreadNotFoundError({ threadId });
    }
    return thread;
  });

  // Keep the registration span stable across the service extraction.
  const setWatching = Effect.fn("PullRequestsToolkit.setWatching")(function* (input: {
    readonly threadId: ThreadId;
    readonly target: PullRequestTarget;
    readonly watching: boolean;
    readonly until?: PullRequestWatchUntil | undefined;
    readonly deployTargets?: ReadonlyArray<PullRequestDeployTargetInput> | undefined; // microcode
  }) {
    const { watching } = input;
    const call = yield* Effect.acquireRelease(
      Effect.sync(() => {
        inFlight.add(++lastCall);
        return lastCall;
      }),
      (call) =>
        Effect.sync(() => {
          inFlight.delete(call);
          const oldest = Math.min(...inFlight);
          for (const [key, stop] of stoppedBy) if (stop < oldest) stoppedBy.delete(key);
          for (const [key, stop] of lastStop) if (stop.through < oldest) lastStop.delete(key);
        }),
    );
    const thread = yield* requireThread(input.threadId);
    const project = yield* pullRequests
      .addressedProject(thread.projectId)
      .pipe(Effect.mapError((cause) => new PullRequestWatchFailedError({ cause })));
    const target = namesPullRequest(input.target)
      ? yield* resolveTarget(input.target, project)
      : yield* resolveBranchTarget(thread, project, (ref) =>
          pullRequests.summary(ref).pipe(
            Effect.catchTags({
              PullRequestOperationError: (cause) =>
                Effect.fail(new PullRequestWatchFailedError({ cause })),
            }),
          ),
        );
    const visibleLinks = threadPullRequestsOf(thread).filter(
      (link) => link.source !== "stack-dismissed",
    );
    // A link made before a repository rename keeps the old name, while its URL names the new one.
    const before =
      visibleLinks.find((link) => threadPullRequestKeysEqual(link, target)) ??
      visibleLinks.find((link) => {
        const named = sourceControlDefinitions.parseChangeRequestUrl(link.url)?.link;
        return named !== undefined && threadPullRequestKeysEqual(named, target);
      });
    const key = before ?? target;
    const callKey = `${thread.id}\u0000${threadPullRequestKeyOf(key)}`;
    if (!watching) stoppedBy.set(callKey, Math.max(stoppedBy.get(callKey) ?? 0, call));
    const watchedLink = (shell: Parameters<typeof threadPullRequestsOf>[0]) =>
      threadPullRequestsOf(shell).find(
        (link) => link.source !== "stack-dismissed" && threadPullRequestKeysEqual(link, key),
      );
    if (watching && thread.lineage.relationshipToParent === "subagent") {
      return yield* new PullRequestWatchFromSubagentError();
    }
    const wasWatching = before?.watch !== undefined;
    // microcode: resolve and validate post-merge deploy targets when requested.
    // An empty list means none: clients that fill every optional field send `[]`.
    const requestedDeployTargets =
      input.deployTargets !== undefined && input.deployTargets.length > 0
        ? input.deployTargets
        : undefined;
    const wantsDeploy =
      watching &&
      (requestedDeployTargets !== undefined ||
        (input.until === "deployed" && !hasPendingDeployTargets(before?.watch)));
    let resolvedDeployTargets: ReadonlyArray<PullRequestDeployTargetWatch> | undefined;
    if (wantsDeploy) {
      const supported = yield* pullRequests
        .supportsDeployTargets({
          projectId: thread.projectId,
          host: target.host,
          repository: target.repository,
          number: target.number,
        })
        .pipe(
          Effect.catchTags({
            PullRequestOperationError: (cause) =>
              Effect.fail(new PullRequestWatchFailedError({ cause })),
          }),
        );
      if (!supported) {
        return yield* new PullRequestWatchDeployConfigError({
          detail: "Post-merge deploy watching is only supported on GitHub repositories.",
        });
      }
      const needsConfig =
        requestedDeployTargets === undefined ||
        requestedDeployTargets.some((entry) => typeof entry === "string");
      let configuredDeployTargets = undefined as
        | Readonly<Record<string, PullRequestDeployTargetWatch["spec"]>>
        | undefined;
      if (needsConfig) {
        const rootFile =
          project === undefined ? Option.none() : yield* projectFiles.load(project.workspaceRoot);
        const worktreeFile =
          thread.worktreePath !== null && thread.worktreePath !== project?.workspaceRoot
            ? yield* projectFiles.load(thread.worktreePath)
            : Option.none();
        const fromRoot = Option.isSome(rootFile) ? rootFile.value.deployTargets : undefined;
        const fromWorktree = Option.isSome(worktreeFile)
          ? worktreeFile.value.deployTargets
          : undefined;
        if (fromRoot !== undefined || fromWorktree !== undefined) {
          configuredDeployTargets = { ...fromRoot, ...fromWorktree };
        }
      }
      const resolved = resolveDeployTargets(requestedDeployTargets, configuredDeployTargets);
      if (Result.isFailure(resolved)) {
        return yield* new PullRequestWatchDeployConfigError({ detail: resolved.failure });
      }
      resolvedDeployTargets = resolved.success;
    }
    const effectiveUntil: PullRequestWatchUntil | undefined =
      input.until ??
      (resolvedDeployTargets !== undefined &&
      pullRequestWatchUntilOf(before?.watch) !== "failure-or-merged"
        ? "deployed"
        : undefined);
    const allowMerged =
      (resolvedDeployTargets?.length ?? 0) > 0 || hasPendingDeployTargets(before?.watch);
    // A watch on an ended PR could only report that it ended, so report it now instead.
    const alreadyEnded = (state: "merged" | "closed") => ({
      ...target,
      watching: false,
      wasWatching,
      state,
    });
    // A closed snapshot still gets a read below, since the PR may have reopened.
    if (watching && !allowMerged && before?.snapshot?.state === "merged") {
      return alreadyEnded("merged");
    }
    // A pending rollup has no failure yet, so any failure the first read finds is news.
    let checksPendingAtStart: boolean | undefined;
    let checksStateAtStart: PullRequestChecksState | undefined;
    let mergeCommitShaAtStart: string | null | undefined;
    let mergedBaseBranchAtStart: string | undefined;
    if (watching && (!wasWatching || (allowMerged && before?.watch?.mergeCommitSha == null))) {
      const read = yield* pullRequests
        .summary(
          {
            projectId: thread.projectId,
            host: target.host,
            repository: target.repository,
            number: target.number,
            allowStale: false,
          },
          { recoverTransientFailure: false, bypassCache: true },
        )
        .pipe(
          Effect.catchTags({
            // Host and transport errors can recover while the watch is active.
            // A failed read leaves the seed to the link's last sync.
            PullRequestOperationError: () => Effect.undefined,
          }),
        );
      if (read?.state === "closed") return alreadyEnded("closed");
      if (read?.state === "merged") {
        if (!allowMerged) return alreadyEnded("merged");
        checksPendingAtStart = false;
        mergedBaseBranchAtStart = read.baseBranch;
        const detail = yield* pullRequests
          .detail({
            projectId: thread.projectId,
            host: target.host,
            repository: target.repository,
            number: target.number,
            allowStale: false,
          })
          .pipe(
            Effect.catchTags({
              PullRequestOperationError: () => Effect.undefined,
            }),
          );
        mergeCommitShaAtStart = detail?.mergeCommitSha ?? null;
        if (detail?.baseBranch !== undefined) mergedBaseBranchAtStart = detail.baseBranch;
      } else {
        checksPendingAtStart = read === undefined ? undefined : read.checksState === "pending";
        checksStateAtStart =
          effectiveUntil === "failure-or-merged" ? undefined : (read?.checksState ?? undefined);
      }
    }
    const uuid = yield* random.uuidV4().pipe(Effect.orDie);
    const update = Effect.gen(function* () {
      if (watching && (stoppedBy.get(callKey) ?? 0) > call) {
        checksStateAtStart = undefined;
        return;
      }
      const stop = lastStop.get(callKey);
      const expectedEndedWatch =
        before?.watch !== undefined &&
        stop !== undefined &&
        stop.call < call &&
        stop.through >= call &&
        stop.endedStartedAt === before.watch.startedAt
          ? before.watch.startedAt
          : (before?.endedWatch?.startedAt ?? null);
      const result = yield* engine
        .dispatch({
          type: "thread.pull-request.watch",
          commandId: CommandId.make(`server:mcp-pr-watch:${thread.id}:${uuid}`),
          threadId: thread.id,
          host: key.host,
          repository: key.repository,
          number: key.number,
          watching,
          ...(watching ? { link: { url: target.url, source: "agent" as const } } : {}),
          ...(watching && effectiveUntil !== undefined && { until: effectiveUntil }),
          ...(watching && resolvedDeployTargets !== undefined
            ? { deployTargets: resolvedDeployTargets }
            : {}), // microcode
          ...(watching && mergeCommitShaAtStart !== undefined
            ? { mergeCommitSha: mergeCommitShaAtStart }
            : {}), // microcode
          ...(watching && mergedBaseBranchAtStart !== undefined
            ? { mergedBaseBranch: mergedBaseBranchAtStart }
            : {}), // microcode
          ...(watching && { expectedEndedWatch }),
          ...(watching && checksPendingAtStart !== undefined
            ? { checksPending: checksPendingAtStart }
            : {}),
        })
        .pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.failCause(cause as Cause.Cause<never>)
              : Effect.fail(new PullRequestWatchFailedError({ cause })),
          ),
        );
      if (watching || result.replayed) return;
      for (const { event } of result.storedEvents) {
        if (event.type !== "thread.pull-request-synced") continue;
        const link = watchedLink(event.payload);
        if (link?.watch === undefined && link?.endedWatch) {
          lastStop.set(callKey, {
            call,
            through: lastCall,
            endedStartedAt: link.endedWatch.startedAt,
          });
        }
      }
    });
    // A cancellation after commit must not lose the stop before a waiting start sees it.
    const after = yield* dispatchLocks.withLock(
      callKey,
      (watching ? update : Effect.uninterruptible(update)).pipe(
        Effect.andThen(requireThread(thread.id)),
      ),
    );
    const now = yield* DateTime.now;
    const snoozedUntil =
      !watching && after.snoozedUntil != null && DateTime.isGreaterThan(after.snoozedUntil, now)
        ? DateTime.formatIso(after.snoozedUntil)
        : undefined;
    const afterWatch = watchedLink(after)?.watch;
    const pendingDeployTargets = pendingDeployTargetNames(afterWatch); // microcode
    return {
      ...target,
      watching: afterWatch !== undefined,
      wasWatching,
      ...(checksStateAtStart !== undefined && { checksState: checksStateAtStart }),
      ...(pendingDeployTargets.length > 0 && { deployTargets: pendingDeployTargets }), // microcode
      ...(snoozedUntil !== undefined && { snoozedUntil }),
    };
  }, Effect.scoped);

  return PullRequestWatchService.of({ setWatching });
});

export const layer = Layer.effect(PullRequestWatchService, make);
