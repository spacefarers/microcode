// microcode: unit tests for GitHub deploy marker checks (tag and workflow commit ancestry).
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Result from "effect/Result";
import { describe, expect, it } from "@effect/vitest";

import * as GitHubRequestPolicy from "../GitHubRequestPolicy.ts";
import { encodeGitHubTagPath, makeGitHubDeployMarkerChecker } from "./gitHubDeployMarkers.ts";

class TestReadError {
  readonly _tag = "TestReadError" as const;
  readonly operation: string;
  readonly cause: unknown;
  constructor(operation: string, cause: unknown) {
    this.operation = operation;
    this.cause = cause;
  }
}

type TestError = TestReadError | GitHubRequestPolicy.GitHubApiNotFoundError;

function makeFixture(routes: Record<string, string | (() => Effect.Effect<string, TestError>)>) {
  const calls: Array<string> = [];
  const handle = <A>(input: {
    readonly cwd: string;
    readonly host: string;
    readonly operation: string;
    readonly path: string;
    readonly decode: (raw: string) => Result.Result<A, unknown>;
  }): Effect.Effect<A, TestError> =>
    Effect.suspend(() => {
      calls.push(input.path);
      const handler = routes[input.path];
      if (handler === undefined) {
        return Effect.fail(
          new GitHubRequestPolicy.GitHubApiNotFoundError({
            host: input.host,
            operation: input.operation,
          }),
        );
      }
      const rawEffect = typeof handler === "string" ? Effect.succeed(handler) : handler();
      return rawEffect.pipe(
        Effect.flatMap((raw) => {
          const decoded = input.decode(raw);
          return Result.isSuccess(decoded)
            ? Effect.succeed(decoded.success)
            : Effect.fail(new TestReadError(input.operation, decoded.failure));
        }),
      );
    });
  return {
    calls,
    checker: makeGitHubDeployMarkerChecker<TestError>({
      restRead: handle,
      revalidatedRestRead: handle,
      readError: (_cwd, operation, cause) => new TestReadError(operation, cause),
      parseRepository: (repo) => {
        const [owner = "", name = ""] = repo.split("/");
        return { owner, name };
      },
      normalizeHost: (host) => host.toLowerCase(),
    }),
  };
}

describe("encodeGitHubTagPath", () => {
  it("encodes valid tags and rejects path traversal", () => {
    expect(encodeGitHubTagPath("release-live")).toBe("release-live");
    expect(encodeGitHubTagPath("releases/v1.0+build")).toBe("releases/v1.0%2Bbuild");
    expect(encodeGitHubTagPath("")).toBeNull();
    expect(encodeGitHubTagPath("/leading")).toBeNull();
    expect(encodeGitHubTagPath("trailing/")).toBeNull();
    expect(encodeGitHubTagPath("a/../b")).toBeNull();
    expect(encodeGitHubTagPath("a//b")).toBeNull();
  });
});

describe("makeGitHubDeployMarkerChecker", () => {
  const base = {
    cwd: "/workspace/app",
    host: "github.com",
    repository: "acme/app",
    mergeCommitSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    baseBranch: "main",
  };

  it.effect("checks lightweight and annotated tags by commit ancestry, not timestamp", () =>
    Effect.gen(function* () {
      const mergeSha = base.mergeCommitSha;
      const descendantSha = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
      const divergedSha = "cccccccccccccccccccccccccccccccccccccccc";
      const annotatedTagSha = "dddddddddddddddddddddddddddddddddddddddd";

      const fixture = makeFixture({
        "repos/acme/app/git/ref/tags/release-live": JSON.stringify({
          ref: "refs/tags/release-live",
          object: { type: "tag", sha: annotatedTagSha },
        }),
        [`repos/acme/app/git/tags/${annotatedTagSha}`]: JSON.stringify({
          object: { type: "commit", sha: descendantSha },
        }),
        [`repos/acme/app/compare/${mergeSha}...${descendantSha}?per_page=1`]: JSON.stringify({
          status: "ahead",
          behind_by: 0,
        }),
        "repos/acme/app/git/ref/tags/canary": JSON.stringify({
          ref: "refs/tags/canary",
          object: { type: "commit", sha: divergedSha },
        }),
        [`repos/acme/app/compare/${mergeSha}...${divergedSha}?per_page=1`]: JSON.stringify({
          status: "diverged",
          behind_by: 1,
        }),
      });
      const checker = yield* fixture.checker;

      const prod = yield* checker.checkDeployTarget({
        ...base,
        target: { type: "tag", tag: "release-live" },
      });
      expect(prod).toEqual({
        reached: true,
        sha: descendantSha,
        url: "https://github.com/acme/app/tree/release-live",
      });

      // Repeat call reuses the cached compare result without hitting compare again.
      const prodAgain = yield* checker.checkDeployTarget({
        ...base,
        target: { type: "tag", tag: "release-live" },
      });
      expect(prodAgain.reached).toBe(true);
      expect(fixture.calls.filter((path) => path.includes("/compare/")).length).toBe(1);

      // Diverged newer commit does NOT count as deployed.
      const canary = yield* checker.checkDeployTarget({
        ...base,
        target: { type: "tag", tag: "canary" },
      });
      expect(canary).toEqual({
        reached: false,
        sha: divergedSha,
        url: "https://github.com/acme/app/tree/canary",
      });
    }),
  );

  it.effect(
    "handles exact-SHA short-circuit, prefix-array ref answers, and no-common-ancestor 404",
    () =>
      Effect.gen(function* () {
        const mergeSha = base.mergeCommitSha;
        const orphanSha = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
        const fixture = makeFixture({
          "repos/acme/app/git/ref/tags/exact": JSON.stringify({
            ref: "refs/tags/exact",
            object: { type: "commit", sha: mergeSha },
          }),
          "repos/acme/app/git/ref/tags/orphan": JSON.stringify({
            ref: "refs/tags/orphan",
            object: { type: "commit", sha: orphanSha },
          }),
          // GitHub returns an array of prefix-matching refs when the exact tag does not exist.
          "repos/acme/app/git/ref/tags/release": JSON.stringify([
            { ref: "refs/tags/release-2", object: { type: "commit", sha: mergeSha } },
          ]),
        });
        const checker = yield* fixture.checker;

        const exact = yield* checker.checkDeployTarget({
          ...base,
          target: { type: "tag", tag: "exact" },
        });
        expect(exact.reached).toBe(true);
        expect(fixture.calls.filter((path) => path.includes("/compare/"))).toEqual([]);

        const orphan = yield* checker.checkDeployTarget({
          ...base,
          target: { type: "tag", tag: "orphan" },
        });
        expect(orphan.reached).toBe(false);

        const missing = yield* Effect.exit(
          checker.checkDeployTarget({
            ...base,
            target: { type: "tag", tag: "release" },
          }),
        );
        expect(Exit.isFailure(missing)).toBe(true);
      }),
  );

  it.effect(
    "checks workflow runs by updated_at desc with event filters, titlePrefixes, and paginated finalizerJob",
    () =>
      Effect.gen(function* () {
        const mergeSha = base.mergeCommitSha;
        const olderSha = "1111111111111111111111111111111111111111";
        const newerSha = "2222222222222222222222222222222222222222";
        const page1Jobs = Array.from({ length: 100 }, (_, index) => ({
          name: `build-${index}`,
          conclusion: "success",
        }));

        const fixture = makeFixture({
          "repos/acme/app/actions/workflows/deploy-staging.yml/runs?branch=main&status=success&per_page=30":
            JSON.stringify({
              workflow_runs: [
                // Newer emergency dispatch excluded by excludeEvents
                {
                  id: 300,
                  run_attempt: 1,
                  head_sha: olderSha,
                  head_branch: "main",
                  conclusion: "success",
                  event: "workflow_dispatch",
                  display_title: "Scheduled staging deploy",
                  updated_at: "2026-12-30T10:05:00Z",
                  html_url: "https://github.com/acme/app/actions/runs/300",
                },
                // Newer run excluded by titlePrefixes
                {
                  id: 299,
                  run_attempt: 1,
                  head_sha: olderSha,
                  head_branch: "main",
                  conclusion: "success",
                  event: "schedule",
                  display_title: "Emergency hotfix build",
                  updated_at: "2026-12-30T10:04:00Z",
                  html_url: "https://github.com/acme/app/actions/runs/299",
                },
                // Newer run missing finalizer job success
                {
                  id: 298,
                  run_attempt: 2,
                  head_sha: olderSha,
                  head_branch: "main",
                  conclusion: "success",
                  event: "schedule",
                  display_title: "Scheduled staging deploy",
                  updated_at: "2026-12-30T10:03:00Z",
                  html_url: "https://github.com/acme/app/actions/runs/298",
                },
                // Verified normal staging run whose head contains mergeCommitSha
                {
                  id: 297,
                  run_attempt: 1,
                  head_sha: newerSha,
                  head_branch: "main",
                  conclusion: "success",
                  event: "schedule",
                  display_title: "Scheduled staging deploy #42",
                  updated_at: "2026-12-30T10:02:00Z",
                  html_url: "https://github.com/acme/app/actions/runs/297",
                },
              ],
            }),
          "repos/acme/app/actions/runs/298/attempts/2/jobs?per_page=100&page=1": JSON.stringify({
            jobs: [{ name: "Finalize staging promotion / finalize", conclusion: "skipped" }],
          }),
          "repos/acme/app/actions/runs/297/attempts/1/jobs?per_page=100&page=1": JSON.stringify({
            jobs: page1Jobs,
          }),
          "repos/acme/app/actions/runs/297/attempts/1/jobs?per_page=100&page=2": JSON.stringify({
            jobs: [{ name: "Finalize staging promotion / finalize", conclusion: "success" }],
          }),
          [`repos/acme/app/compare/${mergeSha}...${newerSha}?per_page=1`]: JSON.stringify({
            status: "ahead",
            behind_by: 0,
          }),
        });
        const checker = yield* fixture.checker;

        const result = yield* checker.checkDeployTarget({
          ...base,
          target: {
            type: "workflow",
            workflow: "deploy-staging.yml",
            excludeEvents: ["workflow_dispatch"],
            titlePrefixes: ["Scheduled staging deploy", "On-demand staging deploy"],
            finalizerJob: "Finalize staging promotion / finalize",
          },
        });
        expect(result).toEqual({
          reached: true,
          sha: newerSha,
          url: "https://github.com/acme/app/actions/runs/297",
        });

        // Repeat call reuses cached finalizerJob and compare answers.
        const again = yield* checker.checkDeployTarget({
          ...base,
          target: {
            type: "workflow",
            workflow: "deploy-staging.yml",
            excludeEvents: ["workflow_dispatch"],
            titlePrefixes: ["Scheduled staging deploy", "On-demand staging deploy"],
            finalizerJob: "Finalize staging promotion / finalize",
          },
        });
        expect(again.reached).toBe(true);
        expect(fixture.calls.filter((path) => path.includes("/jobs?")).length).toBe(3);
      }),
  );

  it.effect("returns waiting when no verified workflow run exists yet", () =>
    Effect.gen(function* () {
      const fixture = makeFixture({
        "repos/acme/app/actions/workflows/deploy-staging.yml/runs?branch=release&status=success&per_page=30":
          JSON.stringify({ workflow_runs: [] }),
      });
      const checker = yield* fixture.checker;

      const result = yield* checker.checkDeployTarget({
        ...base,
        target: {
          type: "workflow",
          workflow: "deploy-staging.yml",
          branch: "release",
        },
      });
      expect(result).toEqual({ reached: false, sha: null, url: null });
    }),
  );
});
