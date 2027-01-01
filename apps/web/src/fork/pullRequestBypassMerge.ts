import type {
  PullRequestDetail,
  PullRequestMergeMethod,
} from "@t3tools/contracts/pullRequest";
import { msg } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";
import { readLocalApi } from "~/localApi";

/**
 * An admin merge, like `gh pr merge --admin`: offered only where the host says the viewer may
 * bypass branch rules, and only while a normal merge is not available right now.
 */
export function showsBypassMerge(input: {
  readonly detail: Pick<PullRequestDetail, "state" | "isDraft" | "viewerCanBypassRules"> | null;
  readonly canMerge: boolean;
  readonly mergesNormally: boolean;
  readonly conflicting: boolean;
  readonly hasMergeMethod: boolean;
}): boolean {
  return (
    input.detail?.state === "open" &&
    input.detail.viewerCanBypassRules === true &&
    !input.detail.isDraft &&
    input.canMerge &&
    !input.mergesNormally &&
    !input.conflicting &&
    input.hasMergeMethod
  );
}

const BYPASS_MERGE_DESCRIPTIONS: Record<PullRequestMergeMethod, string> = {
  merge: msg(
    "This merges now using a merge commit and bypasses branch rules, so required checks and reviews are skipped.",
  ),
  squash: msg(
    "This squashes and merges now, bypassing branch rules, so required checks and reviews are skipped.",
  ),
  rebase: msg(
    "This rebases and merges now, bypassing branch rules, so required checks and reviews are skipped.",
  ),
  "fast-forward": msg(
    "This fast-forwards now, bypassing branch rules, so required checks and reviews are skipped.",
  ),
};

export async function confirmBypassMerge(resolve: MessageResolver, method: PullRequestMergeMethod) {
  const confirmed = await readLocalApi()?.dialogs.confirm(
    [
      resolve(msg("Merge without waiting for requirements?")),
      resolve(BYPASS_MERGE_DESCRIPTIONS[method]),
    ].join("\n"),
    { variant: "destructive" },
  );
  return confirmed === true;
}
