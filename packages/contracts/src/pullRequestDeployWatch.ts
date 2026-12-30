// microcode: generalizable post-merge deployment milestone watching for pull requests.
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";

const DEPLOY_TARGET_NAME_MAX_LENGTH = 120;
const DEPLOY_TARGET_VALUE_MAX_LENGTH = 256;
export const PULL_REQUEST_DEPLOY_TARGETS_MAX = 20;

// Encoded-side annotations survive into JSON Schema for t3.json; decoding trims and rejects empty strings.
const trimmedNonEmpty = (description: string, maxLength = DEPLOY_TARGET_VALUE_MAX_LENGTH) => {
  const encoded = Schema.String.annotate({ description }).check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(maxLength),
  );
  return encoded.pipe(Schema.decodeTo(encoded, SchemaTransformation.trim()));
};

const trimmedNonEmptyArray = (description: string) =>
  Schema.Array(trimmedNonEmpty(description)).check(Schema.isMaxLength(50));

export const PullRequestDeployTargetName = trimmedNonEmpty(
  'Target name (e.g. "staging", "prod").',
  DEPLOY_TARGET_NAME_MAX_LENGTH,
);
export type PullRequestDeployTargetName = typeof PullRequestDeployTargetName.Type;

export const PullRequestDeployTagTarget = Schema.Struct({
  type: Schema.Literal("tag"),
  tag: trimmedNonEmpty('Remote Git tag name (e.g. "release-live").'),
});
export type PullRequestDeployTagTarget = typeof PullRequestDeployTagTarget.Type;

export const PullRequestDeployWorkflowTarget = Schema.Struct({
  type: Schema.Literal("workflow"),
  workflow: trimmedNonEmpty('Actions workflow file or ID (e.g. "deploy-staging.yml").'),
  branch: Schema.optionalKey(trimmedNonEmpty("Target branch (default: PR base branch).")),
  includeEvents: Schema.optionalKey(trimmedNonEmptyArray("Allowed trigger events.")),
  excludeEvents: Schema.optionalKey(trimmedNonEmptyArray("Ignored trigger events.")),
  titlePrefixes: Schema.optionalKey(trimmedNonEmptyArray("Required display_title prefixes.")),
  finalizerJob: Schema.optionalKey(trimmedNonEmpty("Job name required to succeed on the run.")),
});
export type PullRequestDeployWorkflowTarget = typeof PullRequestDeployWorkflowTarget.Type;

export const PullRequestDeployTargetSpec = Schema.Union([
  PullRequestDeployTagTarget,
  PullRequestDeployWorkflowTarget,
]);
export type PullRequestDeployTargetSpec = typeof PullRequestDeployTargetSpec.Type;

export const PullRequestDeployTargetInlineInput = Schema.Union([
  Schema.Struct({
    name: Schema.optional(PullRequestDeployTargetName),
    ...PullRequestDeployTagTarget.fields,
  }),
  Schema.Struct({
    name: Schema.optional(PullRequestDeployTargetName),
    ...PullRequestDeployWorkflowTarget.fields,
  }),
]);
export type PullRequestDeployTargetInlineInput = typeof PullRequestDeployTargetInlineInput.Type;

/** Either a named target from `t3.json`'s `deployTargets` or an inline tag/workflow marker. */
export const PullRequestDeployTargetInput = Schema.Union([
  PullRequestDeployTargetName,
  PullRequestDeployTargetInlineInput,
]);
export type PullRequestDeployTargetInput = typeof PullRequestDeployTargetInput.Type;

export const PullRequestDeployTargetWatch = Schema.Struct({
  name: TrimmedNonEmptyString,
  spec: PullRequestDeployTargetSpec,
  /** Set once the marker contains the PR's merge commit so each milestone wakes once. */
  reachedAt: Schema.optional(IsoDateTime),
  reachedSha: Schema.optional(TrimmedNonEmptyString),
  reachedUrl: Schema.optional(TrimmedNonEmptyString),
});
export type PullRequestDeployTargetWatch = typeof PullRequestDeployTargetWatch.Type;

export const PullRequestWatchExtendedUntil = Schema.Literals([
  "all-checks",
  "failure-or-merged",
  "deployed",
]);
export type PullRequestWatchExtendedUntil = typeof PullRequestWatchExtendedUntil.Type;

export interface PullRequestDeployTargetCheckResult {
  readonly reached: boolean;
  readonly sha: string | null;
  readonly url: string | null;
}

export function hasPendingDeployTargets(
  watch:
    | { readonly deployTargets?: ReadonlyArray<PullRequestDeployTargetWatch> | undefined }
    | undefined,
): boolean {
  return watch?.deployTargets?.some((target) => target.reachedAt === undefined) ?? false;
}

export function pendingDeployTargetNames(
  watch:
    | { readonly deployTargets?: ReadonlyArray<PullRequestDeployTargetWatch> | undefined }
    | undefined,
): ReadonlyArray<string> {
  return (watch?.deployTargets ?? [])
    .filter((target) => target.reachedAt === undefined)
    .map((target) => target.name);
}

export function deployTargetSpecEqual(
  left: PullRequestDeployTargetSpec,
  right: PullRequestDeployTargetSpec,
): boolean {
  if (left.type !== right.type) return false;
  if (left.type === "tag" && right.type === "tag") {
    return left.tag === right.tag;
  }
  if (left.type === "workflow" && right.type === "workflow") {
    return (
      left.workflow === right.workflow &&
      left.branch === right.branch &&
      left.finalizerJob === right.finalizerJob &&
      (left.includeEvents ?? []).join("\0") === (right.includeEvents ?? []).join("\0") &&
      (left.excludeEvents ?? []).join("\0") === (right.excludeEvents ?? []).join("\0") &&
      (left.titlePrefixes ?? []).join("\0") === (right.titlePrefixes ?? []).join("\0")
    );
  }
  return false;
}
