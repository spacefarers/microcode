import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { PullRequestRef } from "./pullRequest.ts";

/** One named check, or every failing one when `check` is absent. */
export const PullRequestCheckLogsInput = Schema.Struct({
  ...PullRequestRef.fields,
  check: Schema.optionalKey(TrimmedNonEmptyString),
  tailLines: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2000 }))),
});
export type PullRequestCheckLogsInput = typeof PullRequestCheckLogsInput.Type;

export const PullRequestCheckLog = Schema.Struct({
  name: Schema.String,
  url: Schema.NullOr(Schema.String),
  /** Null when the host holds no log for this check; `detail` says why. */
  log: Schema.NullOr(Schema.String),
  truncated: Schema.Boolean,
  detail: Schema.NullOr(Schema.String),
});
export type PullRequestCheckLog = typeof PullRequestCheckLog.Type;

export const PullRequestRerunChecksInput = Schema.Struct({
  ...PullRequestRef.fields,
  check: Schema.optionalKey(TrimmedNonEmptyString),
});
export type PullRequestRerunChecksInput = typeof PullRequestRerunChecksInput.Type;

export const PullRequestCheckRerun = Schema.Struct({
  name: Schema.String,
  rerun: Schema.Boolean,
  detail: Schema.NullOr(Schema.String),
});
export type PullRequestCheckRerun = typeof PullRequestCheckRerun.Type;
