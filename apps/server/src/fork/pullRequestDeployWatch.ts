// microcode: pure helpers for resolving, evaluating, and formatting post-merge deploy watches.
import {
  deployTargetSpecEqual,
  hasPendingDeployTargets,
  PULL_REQUEST_DEPLOY_TARGETS_MAX,
  type PullRequestDeployTargetCheckResult,
  type PullRequestDeployTargetInput,
  type PullRequestDeployTargetSpec,
  type PullRequestDeployTargetWatch,
} from "@t3tools/contracts/pullRequestDeployWatch";
import type { OrchestrationV2Notification } from "@t3tools/contracts/orchestrationV2";
import type {
  type PullRequestWatchUntil,
  type ThreadPullRequestWatch,
} from "@t3tools/contracts/threadPullRequest";
import { PRODUCT_NAME } from "@t3tools/shared/productIdentity";
import * as Result from "effect/Result";

export interface ReachedDeployTarget {
  readonly name: string;
  readonly sha: string | null;
  readonly url: string | null;
}

export function pullRequestWatchUntilOf(
  watch: ThreadPullRequestWatch | undefined,
): PullRequestWatchUntil {
  return watch?.extendedUntil ?? watch?.until ?? "checks";
}

/** Stores newer modes beside `until`, which older clients decode strictly. */
export function withPullRequestWatchUntil(
  watch: ThreadPullRequestWatch,
  until: PullRequestWatchUntil | undefined,
): ThreadPullRequestWatch {
  if (until === undefined || until === pullRequestWatchUntilOf(watch)) return watch;
  const { until: _until, extendedUntil: _extended, ...rest } = watch;
  switch (until) {
    case "checks":
      return rest;
    case "merged":
      return { ...rest, until };
    case "all-checks":
      return { ...rest, extendedUntil: until };
    case "failure-or-merged":
    case "deployed":
      return { ...rest, until: "merged", extendedUntil: until };
  }
}

function isValidTagName(tag: string): boolean {
  const trimmed = tag.trim();
  if (trimmed.length === 0 || trimmed.startsWith("/") || trimmed.endsWith("/")) return false;
  const segments = trimmed.split("/");
  return segments.every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

function normalizeSpec(
  spec: PullRequestDeployTargetSpec,
): Result.Result<PullRequestDeployTargetSpec, string> {
  if (spec.type === "tag") {
    if (!isValidTagName(spec.tag)) {
      return Result.fail(
        `Invalid tag name "${spec.tag}". Tag names cannot be empty, start or end with "/", or contain ".." segments.`,
      );
    }
    return Result.succeed({ type: "tag", tag: spec.tag });
  }
  return Result.succeed({
    type: "workflow",
    workflow: spec.workflow,
    ...(spec.branch !== undefined ? { branch: spec.branch } : {}),
    ...(spec.includeEvents !== undefined && spec.includeEvents.length > 0
      ? { includeEvents: [...spec.includeEvents] }
      : {}),
    ...(spec.excludeEvents !== undefined && spec.excludeEvents.length > 0
      ? { excludeEvents: [...spec.excludeEvents] }
      : {}),
    ...(spec.titlePrefixes !== undefined && spec.titlePrefixes.length > 0
      ? { titlePrefixes: [...spec.titlePrefixes] }
      : {}),
    ...(spec.finalizerJob !== undefined ? { finalizerJob: spec.finalizerJob } : {}),
  });
}

/**
 * Resolves requested deploy target names and inline specs against the repository's `t3.json`
 * `deployTargets` map into normalized watch targets.
 */
export function resolveDeployTargets(
  requested: ReadonlyArray<PullRequestDeployTargetInput> | undefined,
  configured: Readonly<Record<string, PullRequestDeployTargetSpec>> | undefined,
): Result.Result<ReadonlyArray<PullRequestDeployTargetWatch>, string> {
  const availableNames = Object.keys(configured ?? {});
  const items: ReadonlyArray<PullRequestDeployTargetInput> =
    requested !== undefined ? requested : availableNames;

  if (items.length === 0) {
    return Result.fail(
      'No deploy targets are configured in t3.json ("deployTargets"). Configure named targets there or pass inline { type: "tag", tag } / { type: "workflow", workflow } entries in deployTargets.',
    );
  }
  if (items.length > PULL_REQUEST_DEPLOY_TARGETS_MAX) {
    return Result.fail(
      `At most ${PULL_REQUEST_DEPLOY_TARGETS_MAX} deploy targets can be watched per pull request.`,
    );
  }

  const seen = new Set<string>();
  const resolved: Array<PullRequestDeployTargetWatch> = [];
  for (const item of items) {
    let name: string;
    let rawSpec: PullRequestDeployTargetSpec;
    if (typeof item === "string") {
      const configuredSpec =
        configured !== undefined && Object.hasOwn(configured, item) ? configured[item] : undefined;
      if (configuredSpec === undefined) {
        const hint =
          availableNames.length > 0
            ? `Configured targets in t3.json: ${availableNames.join(", ")}.`
            : 'No targets are configured in t3.json ("deployTargets"). Pass an inline { type: "tag", tag } or { type: "workflow", workflow } target instead.';
        return Result.fail(`Unknown deploy target "${item}". ${hint}`);
      }
      name = item;
      rawSpec = configuredSpec;
    } else {
      const { name: explicitName, ...specFields } = item;
      name = explicitName ?? (item.type === "tag" ? item.tag : item.workflow);
      rawSpec = specFields;
    }

    const dedupeKey = name.toLowerCase();
    if (seen.has(dedupeKey)) {
      return Result.fail(`Duplicate deploy target name "${name}". Pass each target once.`);
    }
    seen.add(dedupeKey);

    const normalized = normalizeSpec(rawSpec);
    if (Result.isFailure(normalized)) return Result.fail(normalized.failure);
    resolved.push({ name, spec: normalized.success });
  }
  return Result.succeed(resolved);
}

/**
 * Replaces or attaches deploy targets on an active watch while preserving already-reached state for
 * unchanged target specs so idempotent re-calls never wake twice for the same milestone.
 */
export function attachDeployTargets(
  existing: ReadonlyArray<PullRequestDeployTargetWatch> | undefined,
  requested: ReadonlyArray<PullRequestDeployTargetWatch>,
): ReadonlyArray<PullRequestDeployTargetWatch> {
  if (existing === undefined || existing.length === 0) return requested;
  const attached = requested.map((next) => {
    const prior = existing.find(
      (candidate) =>
        candidate.name.toLowerCase() === next.name.toLowerCase() &&
        deployTargetSpecEqual(candidate.spec, next.spec),
    );
    return prior?.reachedAt !== undefined
      ? {
          ...next,
          reachedAt: prior.reachedAt,
          ...(prior.reachedSha !== undefined ? { reachedSha: prior.reachedSha } : {}),
          ...(prior.reachedUrl !== undefined ? { reachedUrl: prior.reachedUrl } : {}),
        }
      : next;
  });
  // With nothing left pending the caller would get no answer, so report these targets again.
  return hasPendingDeployTargets({ deployTargets: attached }) ? attached : requested;
}

/**
 * The agent's current target list wins over an in-flight reactor sync, which only adds the
 * milestones it saw reached.
 */
export function mergeSyncedDeployTargets(
  existing: ReadonlyArray<PullRequestDeployTargetWatch> | undefined,
  synced: ReadonlyArray<PullRequestDeployTargetWatch> | undefined,
): ReadonlyArray<PullRequestDeployTargetWatch> | undefined {
  if (existing === undefined || existing.length === 0) return synced;
  if (synced === undefined || synced.length === 0) return existing;
  return deployTargetsSpecSignature(existing) === deployTargetsSpecSignature(synced)
    ? synced
    : attachDeployTargets(synced, existing);
}

export function deployTargetsSignature(
  targets: ReadonlyArray<PullRequestDeployTargetWatch> | undefined,
): string {
  if (targets === undefined || targets.length === 0) return "";
  return targets
    .map((target) =>
      JSON.stringify([
        target.name,
        target.spec,
        target.reachedAt ?? null,
        target.reachedSha ?? null,
        target.reachedUrl ?? null,
      ]),
    )
    .join("\n");
}

export function deployTargetsSpecSignature(
  targets: ReadonlyArray<PullRequestDeployTargetWatch> | undefined,
): string {
  if (targets === undefined || targets.length === 0) return "";
  return targets.map((target) => JSON.stringify([target.name, target.spec])).join("\n");
}

export function deploySpecLookupKey(
  mergeCommitSha: string,
  baseBranch: string,
  spec: PullRequestDeployTargetSpec,
): string {
  return spec.type === "tag"
    ? `tag\u0001${mergeCommitSha}\u0001${baseBranch}\u0001${spec.tag}`
    : [
        "workflow",
        mergeCommitSha,
        baseBranch,
        spec.workflow,
        spec.branch ?? "",
        (spec.includeEvents ?? []).join("\u0002"),
        (spec.excludeEvents ?? []).join("\u0002"),
        (spec.titlePrefixes ?? []).join("\u0002"),
        spec.finalizerJob ?? "",
      ].join("\u0001");
}

export function evaluateDeployTargetResults(
  watch: ThreadPullRequestWatch,
  results: ReadonlyMap<string, PullRequestDeployTargetCheckResult>,
  nowIso: string,
): {
  readonly next: ThreadPullRequestWatch;
  readonly newlyReached: ReadonlyArray<ReachedDeployTarget>;
  readonly remaining: ReadonlyArray<string>;
  readonly allReached: boolean;
} {
  const targets = watch.deployTargets ?? [];
  const newlyReached: Array<ReachedDeployTarget> = [];
  const nextTargets = targets.map((target): PullRequestDeployTargetWatch => {
    if (target.reachedAt !== undefined) return target;
    const outcome = results.get(target.name);
    if (outcome?.reached !== true) return target;
    newlyReached.push({
      name: target.name,
      sha: outcome.sha,
      url: outcome.url,
    });
    return {
      ...target,
      reachedAt: nowIso,
      ...(outcome.sha !== null ? { reachedSha: outcome.sha } : {}),
      ...(outcome.url !== null ? { reachedUrl: outcome.url } : {}),
    };
  });
  const remaining = nextTargets
    .filter((target) => target.reachedAt === undefined)
    .map((target) => target.name);
  return {
    next: {
      ...watch,
      deployTargets: nextTargets,
    },
    newlyReached,
    remaining,
    allReached: targets.length > 0 && remaining.length === 0,
  };
}

const RELEASE_MARKER_DISCLAIMER =
  "Release markers confirm commit ancestry only, not runtime health, feature flags, client delivery, or worker drain.";

export function pullRequestDeployWakeMessage(input: {
  readonly number: number;
  readonly url: string;
  readonly mergeCommitSha: string;
  readonly baseBranch: string | undefined;
  readonly newlyReached: ReadonlyArray<ReachedDeployTarget>;
  readonly remaining: ReadonlyArray<string>;
}): { readonly text: string; readonly notification: OrchestrationV2Notification } {
  const shortMerge = input.mergeCommitSha.slice(0, 10);
  const intoBase = input.baseBranch ? ` into ${input.baseBranch}` : "";
  const lines = input.newlyReached.map((target) => {
    const details = [
      ...(target.sha ? [target.sha.slice(0, 10)] : []),
      ...(target.url ? [target.url] : []),
    ].join(" ");
    return `- Reached ${target.name}${details.length > 0 ? `: ${details}` : ""}`;
  });
  const allDone = input.remaining.length === 0;
  const reachedList = input.newlyReached.map((target) => target.name).join(", ");
  const text = [
    `Deploy update for pull request #${input.number} (${input.url}, merge commit ${shortMerge}${intoBase}):`,
    ...lines,
    ...(allDone ? [] : [`- Still watching: ${input.remaining.join(", ")}`]),
    "",
    allDone
      ? `All requested deploy targets reached this commit, so ${PRODUCT_NAME} stopped watching it. ${RELEASE_MARKER_DISCLAIMER}`
      : `${RELEASE_MARKER_DISCLAIMER} ${PRODUCT_NAME} stays on watch for the remaining deploy targets; end your turn after acting, or call unwatch_pull_request to stop early.`,
  ].join("\n");
  return {
    text,
    notification: {
      source: { kind: "monitor" },
      outcome: allDone ? "completed" : "updated",
      summary: allDone
        ? `#${input.number}: reached ${reachedList}, stopped watching`
        : `#${input.number}: reached ${reachedList} (waiting on ${input.remaining.join(", ")})`,
    },
  };
}
