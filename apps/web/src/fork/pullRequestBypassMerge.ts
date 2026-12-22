import type { PullRequestDetail } from "@t3tools/contracts";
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

export async function confirmBypassMerge(resolve: MessageResolver, method: string) {
  const confirmed = await readLocalApi()?.dialogs.confirm(
    [
      resolve(msg("Merge without waiting for requirements?")),
      resolve(
        msg`This merges now (${{ method }}) and bypasses branch rules, so required checks and reviews are skipped.`,
      ),
    ].join("\n"),
    { variant: "destructive" },
  );
  return confirmed === true;
}
