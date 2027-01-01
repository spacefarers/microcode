// microcode: GitHub REST deploy-marker checks (remote tags and Actions workflows by commit ancestry).
import type {
  PullRequestDeployTargetCheckResult,
  PullRequestDeployTargetSpec,
} from "@t3tools/contracts/pullRequestDeployWatch";
import { decodeJsonResult } from "@t3tools/shared/schemaJson";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Hash from "effect/Hash";
import type * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import * as GitHubRequestPolicy from "../GitHubRequestPolicy.ts";

const MAX_TAG_DEREF_HOPS = 5;
const MAX_WORKFLOW_JOB_PAGES = 20;
const WORKFLOW_RUNS_PER_PAGE = 30;
const IMMUTABLE_CACHE_TTL = Duration.hours(24);

const GitRefObject = Schema.Struct({
  type: Schema.String,
  sha: Schema.String,
});

const GitRefEntry = Schema.Struct({
  ref: Schema.String,
  object: GitRefObject,
});

const GitRefResponse = Schema.Union([GitRefEntry, Schema.Array(GitRefEntry)]);
const GitTagObject = Schema.Struct({
  object: GitRefObject,
});
const CompareResponse = Schema.Struct({
  status: Schema.String,
  behind_by: Schema.Number,
});
const WorkflowRunRow = Schema.Struct({
  id: Schema.Number,
  run_attempt: Schema.optional(Schema.Number),
  head_sha: Schema.String,
  head_branch: Schema.NullOr(Schema.String),
  conclusion: Schema.NullOr(Schema.String),
  event: Schema.optional(Schema.String),
  display_title: Schema.optional(Schema.String),
  updated_at: Schema.String,
  html_url: Schema.String,
});
const WorkflowRunsResponse = Schema.Struct({
  workflow_runs: Schema.Array(WorkflowRunRow),
});
const AttemptJobsResponse = Schema.Struct({
  jobs: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      conclusion: Schema.NullOr(Schema.String),
    }),
  ),
});

const decodeGitRefResponse = decodeJsonResult(GitRefResponse);
const decodeGitTagObject = decodeJsonResult(GitTagObject);
const decodeCompareResponse = decodeJsonResult(CompareResponse);
const decodeWorkflowRunsResponse = decodeJsonResult(WorkflowRunsResponse);
const decodeAttemptJobsResponse = decodeJsonResult(AttemptJobsResponse);

/** Rejects path-traversal or empty segments before building a GitHub git/ref/tags URL. */
export function encodeGitHubTagPath(tag: string): string | null {
  const trimmed = tag.trim();
  if (trimmed.length === 0 || trimmed.startsWith("/") || trimmed.endsWith("/")) return null;
  const segments = trimmed.split("/");
  if (segments.some((segment) => segment.length === 0 || segment === "." || segment === "..")) {
    return null;
  }
  return segments.map(encodeURIComponent).join("/");
}

class KeyedLookup<A, E> {
  readonly key: string;
  readonly run: Effect.Effect<A, E>;

  constructor(key: string, run: Effect.Effect<A, E>) {
    this.key = key;
    this.run = run;
  }

  [Equal.symbol](that: unknown): boolean {
    return that instanceof KeyedLookup && that.key === this.key;
  }

  [Hash.symbol](): number {
    return Hash.string(this.key);
  }
}

export interface GitHubDeployMarkerRestDeps<E> {
  readonly restRead: <A>(input: {
    readonly cwd: string;
    readonly host: string;
    readonly operation: string;
    readonly path: string;
    readonly decode: (raw: string) => Result.Result<A, unknown>;
  }) => Effect.Effect<A, E>;
  readonly revalidatedRestRead: <A>(input: {
    readonly cwd: string;
    readonly host: string;
    readonly operation: string;
    readonly path: string;
    readonly decode: (raw: string) => Result.Result<A, unknown>;
  }) => Effect.Effect<A, E>;
  readonly readError: (cwd: string, operation: string, cause: unknown) => E;
  readonly parseRepository: (repository: string) => {
    readonly owner: string;
    readonly name: string;
  };
  readonly normalizeHost: (host: string) => string;
}

export const makeGitHubDeployMarkerChecker = Effect.fn("GitHubDeployMarkers.make")(function* <
  E extends { readonly _tag: string },
>(deps: GitHubDeployMarkerRestDeps<E>) {
  // Commit ancestry and completed workflow attempt jobs are immutable; cache only successes.
  const compareCache = yield* Cache.makeWith((request: KeyedLookup<boolean, E>) => request.run, {
    capacity: 512,
    timeToLive: (exit) => (Exit.isSuccess(exit) ? IMMUTABLE_CACHE_TTL : Duration.zero),
  });
  const finalizerCache = yield* Cache.makeWith((request: KeyedLookup<boolean, E>) => request.run, {
    capacity: 256,
    timeToLive: (exit) => (Exit.isSuccess(exit) ? IMMUTABLE_CACHE_TTL : Duration.zero),
  });

  const containsCommit = Effect.fn("GitHubDeployMarkers.containsCommit")(function* (input: {
    readonly cwd: string;
    readonly host: string;
    readonly owner: string;
    readonly name: string;
    readonly mergeCommitSha: string;
    readonly releaseSha: string;
  }) {
    const merge = input.mergeCommitSha.trim().toLowerCase();
    const release = input.releaseSha.trim().toLowerCase();
    if (merge === release) return true;
    const host = deps.normalizeHost(input.host);
    const key = `${host}\0${input.owner.toLowerCase()}/${input.name.toLowerCase()}\0${merge}\0${release}`;
    return yield* Cache.get(
      compareCache,
      new KeyedLookup(
        key,
        deps
          .restRead({
            cwd: input.cwd,
            host,
            operation: "checkDeployTarget.compare",
            path: `repos/${input.owner}/${input.name}/compare/${encodeURIComponent(merge)}...${encodeURIComponent(release)}?per_page=1`,
            decode: decodeCompareResponse,
          })
          .pipe(
            Effect.map(
              (comparison) =>
                (comparison.status === "ahead" || comparison.status === "identical") &&
                comparison.behind_by === 0,
            ),
            // GitHub returns 404 when two commits share no common ancestor (e.g. an orphan tag).
            Effect.catchIf(
              (error) => error._tag === "GitHubApiNotFoundError",
              () => Effect.succeed(false),
            ),
          ),
      ),
    );
  });

  const hasSuccessfulFinalizerJob = Effect.fn("GitHubDeployMarkers.hasSuccessfulFinalizerJob")(
    function* (input: {
      readonly cwd: string;
      readonly host: string;
      readonly owner: string;
      readonly name: string;
      readonly runId: number;
      readonly attempt: number;
      readonly finalizerJob: string;
    }) {
      const host = deps.normalizeHost(input.host);
      const key = `${host}\0${input.owner.toLowerCase()}/${input.name.toLowerCase()}\0${input.runId}\0${input.attempt}\0${input.finalizerJob}`;
      return yield* Cache.get(
        finalizerCache,
        new KeyedLookup(
          key,
          Effect.gen(function* () {
            for (let page = 1; page <= MAX_WORKFLOW_JOB_PAGES; page++) {
              const jobsPage = yield* deps.restRead({
                cwd: input.cwd,
                host,
                operation: "checkDeployTarget.finalizerJob",
                path: `repos/${input.owner}/${input.name}/actions/runs/${input.runId}/attempts/${input.attempt}/jobs?per_page=100&page=${page}`,
                decode: decodeAttemptJobsResponse,
              });
              if (
                jobsPage.jobs.some(
                  (job) => job.name === input.finalizerJob && job.conclusion === "success",
                )
              ) {
                return true;
              }
              if (jobsPage.jobs.length < 100) break;
            }
            return false;
          }),
        ),
      );
    },
  );

  const checkDeployTarget = Effect.fn("GitHubDeployMarkers.checkDeployTarget")(function* (input: {
    readonly cwd: string;
    readonly host: string;
    readonly repository: string;
    readonly mergeCommitSha: string;
    readonly baseBranch: string;
    readonly target: PullRequestDeployTargetSpec;
  }): Effect.fn.Return<
    PullRequestDeployTargetCheckResult,
    E | GitHubRequestPolicy.GitHubApiNotFoundError
  > {
    const host = deps.normalizeHost(input.host);
    const { owner, name } = deps.parseRepository(input.repository);
    if (input.target.type === "tag") {
      const encodedTag = encodeGitHubTagPath(input.target.tag);
      if (encodedTag === null) {
        return yield* Effect.fail(
          deps.readError(
            input.cwd,
            "checkDeployTarget.tag",
            new Error(`Invalid tag name: ${input.target.tag}`),
          ),
        );
      }
      const refResponse = yield* deps.revalidatedRestRead({
        cwd: input.cwd,
        host,
        operation: "checkDeployTarget.tag",
        path: `repos/${owner}/${name}/git/ref/tags/${encodedTag}`,
        decode: decodeGitRefResponse,
      });
      const expectedRef = `refs/tags/${input.target.tag}`;
      const entries = Array.isArray(refResponse) ? refResponse : [refResponse];
      const entry = entries.find((candidate) => candidate.ref === expectedRef);
      if (entry === undefined) {
        return yield* new GitHubRequestPolicy.GitHubApiNotFoundError({
          host,
          operation: "checkDeployTarget.tag",
        });
      }
      let object = entry.object;
      for (let hop = 0; hop < MAX_TAG_DEREF_HOPS && object.type === "tag"; hop++) {
        const annotated = yield* deps.restRead({
          cwd: input.cwd,
          host,
          operation: "checkDeployTarget.tagObject",
          path: `repos/${owner}/${name}/git/tags/${encodeURIComponent(object.sha)}`,
          decode: decodeGitTagObject,
        });
        object = annotated.object;
      }
      if (object.type !== "commit") {
        return yield* Effect.fail(
          deps.readError(
            input.cwd,
            "checkDeployTarget.tag",
            new Error(
              `Tag "${input.target.tag}" did not resolve to a commit (resolved to ${object.type}).`,
            ),
          ),
        );
      }
      const reached = yield* containsCommit({
        cwd: input.cwd,
        host,
        owner,
        name,
        mergeCommitSha: input.mergeCommitSha,
        releaseSha: object.sha,
      });
      return {
        reached,
        sha: object.sha,
        url: `https://${host}/${owner}/${name}/tree/${encodedTag}`,
      };
    }

    const targetBranch = input.target.branch ?? input.baseBranch;
    const runsResponse = yield* deps.revalidatedRestRead({
      cwd: input.cwd,
      host,
      operation: "checkDeployTarget.workflowRuns",
      path: `repos/${owner}/${name}/actions/workflows/${encodeURIComponent(input.target.workflow)}/runs?branch=${encodeURIComponent(targetBranch)}&status=success&per_page=${WORKFLOW_RUNS_PER_PAGE}`,
      decode: decodeWorkflowRunsResponse,
    });
    const sortedRuns = runsResponse.workflow_runs.toSorted((left, right) =>
      right.updated_at.localeCompare(left.updated_at),
    );
    for (const run of sortedRuns) {
      if (run.head_branch !== targetBranch || run.conclusion !== "success") continue;
      if (
        input.target.includeEvents !== undefined &&
        input.target.includeEvents.length > 0 &&
        (run.event === undefined || !input.target.includeEvents.includes(run.event))
      ) {
        continue;
      }
      if (
        input.target.excludeEvents !== undefined &&
        input.target.excludeEvents.length > 0 &&
        run.event !== undefined &&
        input.target.excludeEvents.includes(run.event)
      ) {
        continue;
      }
      if (
        input.target.titlePrefixes !== undefined &&
        input.target.titlePrefixes.length > 0 &&
        (run.display_title === undefined ||
          !input.target.titlePrefixes.some((prefix) => run.display_title!.startsWith(prefix)))
      ) {
        continue;
      }
      if (input.target.finalizerJob !== undefined) {
        const finalized = yield* hasSuccessfulFinalizerJob({
          cwd: input.cwd,
          host,
          owner,
          name,
          runId: run.id,
          attempt: run.run_attempt ?? 1,
          finalizerJob: input.target.finalizerJob,
        });
        if (!finalized) continue;
      }
      const reached = yield* containsCommit({
        cwd: input.cwd,
        host,
        owner,
        name,
        mergeCommitSha: input.mergeCommitSha,
        releaseSha: run.head_sha,
      });
      return {
        reached,
        sha: run.head_sha,
        url: run.html_url,
      };
    }
    return {
      reached: false,
      sha: null,
      url: null,
    };
  });

  return { checkDeployTarget };
});
