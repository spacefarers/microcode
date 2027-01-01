// microcode: unit tests for deploy-target resolution, state merging, and wake formatting.
import type { PullRequestDeployTargetSpec } from "@t3tools/contracts/pullRequestDeployWatch";
import type { ThreadPullRequestWatch } from "@t3tools/contracts/threadPullRequest";
import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";

import {
  attachDeployTargets,
  evaluateDeployTargetResults,
  mergeSyncedDeployTargets,
  pullRequestDeployWakeMessage,
  resolveDeployTargets,
} from "./pullRequestDeployWatch.ts";

const CONFIGURED: Readonly<Record<string, PullRequestDeployTargetSpec>> = {
  staging: {
    type: "workflow",
    workflow: "deploy-staging.yml",
    branch: "main",
    excludeEvents: ["workflow_dispatch"],
    finalizerJob: "Finalize staging promotion / finalize",
  },
  prod: {
    type: "tag",
    tag: "release-live",
  },
};

const baseWatch = (overrides: Partial<ThreadPullRequestWatch> = {}): ThreadPullRequestWatch => ({
  startedAt: "2026-12-30T08:00:00.000Z",
  headSha: "1111111111",
  failedChecks: [],
  passed: true,
  passedChecks: ["test"],
  remarksThrough: "2026-12-30T08:00:00.000Z",
  remarkIds: [],
  conflicting: false,
  wakes: 0,
  until: "merged",
  extendedUntil: "deployed",
  mergeCommitSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  mergedBaseBranch: "main",
  ...overrides,
});

describe("resolveDeployTargets", () => {
  it("resolves named targets from t3.json and inline tag/workflow definitions", () => {
    const resolved = resolveDeployTargets(
      [
        "staging",
        { type: "tag", tag: "canary-live" },
        { name: "eu-prod", type: "workflow", workflow: "deploy-eu.yml", branch: "main" },
      ],
      CONFIGURED,
    );
    expect(Result.isSuccess(resolved)).toBe(true);
    if (Result.isSuccess(resolved)) {
      expect(resolved.success).toEqual([
        { name: "staging", spec: CONFIGURED.staging },
        { name: "canary-live", spec: { type: "tag", tag: "canary-live" } },
        {
          name: "eu-prod",
          spec: { type: "workflow", workflow: "deploy-eu.yml", branch: "main" },
        },
      ]);
    }
  });

  it("defaults to all configured targets when requested is omitted", () => {
    const resolved = resolveDeployTargets(undefined, CONFIGURED);
    expect(Result.isSuccess(resolved)).toBe(true);
    if (Result.isSuccess(resolved)) {
      expect(resolved.success.map((target) => target.name)).toEqual(["staging", "prod"]);
    }
  });

  it("rejects unknown target names, duplicate names, invalid tags, and empty configs", () => {
    const unknown = resolveDeployTargets(["missing"], CONFIGURED);
    expect(Result.isFailure(unknown)).toBe(true);
    if (Result.isFailure(unknown)) {
      expect(unknown.failure).toContain("Unknown deploy target");
      expect(unknown.failure).toContain("staging, prod");
    }

    const dup = resolveDeployTargets(["staging", "STAGING"], CONFIGURED);
    expect(Result.isFailure(dup)).toBe(true);

    const badTag = resolveDeployTargets([{ type: "tag", tag: "a/../b" }], undefined);
    expect(Result.isFailure(badTag)).toBe(true);

    const empty = resolveDeployTargets(undefined, undefined);
    expect(Result.isFailure(empty)).toBe(true);
  });
});

describe("deploy target watch evaluation and wake formatting", () => {
  it("tracks multi-target milestones independently and preserves reached state across updates", () => {
    const initial = baseWatch({
      deployTargets: [
        { name: "staging", spec: CONFIGURED.staging! },
        { name: "prod", spec: CONFIGURED.prod! },
      ],
    });

    const first = evaluateDeployTargetResults(
      initial,
      new Map([
        [
          "staging",
          {
            reached: true,
            sha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            url: "https://github.com/acme/app/actions/runs/99",
          },
        ],
        [
          "prod",
          {
            reached: false,
            sha: "0000000000000000000000000000000000000000",
            url: "https://github.com/acme/app/tree/release-live",
          },
        ],
      ]),
      "2026-12-30T08:10:00.000Z",
    );
    expect(first.newlyReached.map((item) => item.name)).toEqual(["staging"]);
    expect(first.remaining).toEqual(["prod"]);
    expect(first.allReached).toBe(false);

    const partialWake = pullRequestDeployWakeMessage({
      number: 42,
      url: "https://github.com/acme/app/pull/42",
      mergeCommitSha: initial.mergeCommitSha!,
      baseBranch: "main",
      newlyReached: first.newlyReached,
      remaining: first.remaining,
    });
    expect(partialWake.notification).toEqual({
      source: { kind: "monitor" },
      outcome: "updated",
      summary: "#42: reached staging (waiting on prod)",
    });
    expect(partialWake.text).toContain("Still watching: prod");
    expect(partialWake.text).toContain("not runtime health");

    // Re-attaching the same target specs keeps staging reached so it never re-wakes.
    const reattached = attachDeployTargets(first.next.deployTargets, initial.deployTargets!);
    expect(reattached[0]?.reachedAt).toBe("2026-12-30T08:10:00.000Z");
    expect(reattached[1]?.reachedAt).toBeUndefined();

    // Concurrent sync preserves newly added targets.
    const merged = mergeSyncedDeployTargets(
      [...first.next.deployTargets!, { name: "eu", spec: { type: "tag", tag: "eu-live" } }],
      first.next.deployTargets,
    );
    expect(merged?.map((item) => item.name)).toEqual(["staging", "prod", "eu"]);

    // Final milestone reaches prod and ends the watch.
    const second = evaluateDeployTargetResults(
      first.next,
      new Map([
        [
          "prod",
          {
            reached: true,
            sha: "cccccccccccccccccccccccccccccccccccccccc",
            url: "https://github.com/acme/app/tree/release-live",
          },
        ],
      ]),
      "2026-12-30T08:40:00.000Z",
    );
    expect(second.newlyReached.map((item) => item.name)).toEqual(["prod"]);
    expect(second.remaining).toEqual([]);
    expect(second.allReached).toBe(true);

    const finalWake = pullRequestDeployWakeMessage({
      number: 42,
      url: "https://github.com/acme/app/pull/42",
      mergeCommitSha: initial.mergeCommitSha!,
      baseBranch: "main",
      newlyReached: second.newlyReached,
      remaining: second.remaining,
    });
    expect(finalWake.notification).toEqual({
      source: { kind: "monitor" },
      outcome: "completed",
      summary: "#42: reached prod, stopped watching",
    });
    expect(finalWake.text).toContain("stopped watching it");
  });
});
