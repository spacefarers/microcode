/**
 * microcode: sample project, branch and repository shown in settings previews, so the previews
 * name the fork rather than upstream's `t3code` checkout.
 */
import { WORKTREE_BRANCH_PREFIX } from "../git.ts";
import { PRODUCT_NAME, RELEASE_REPOSITORY, RELEASE_REPOSITORY_URL } from "../productIdentity.ts";

export const PREVIEW_REPOSITORY = RELEASE_REPOSITORY;
export const PREVIEW_REPOSITORY_URL = RELEASE_REPOSITORY_URL;
/** The repository's folder name, as a terminal prompt or project list shows it. */
export const PREVIEW_PROJECT_NAME = RELEASE_REPOSITORY.slice(RELEASE_REPOSITORY.indexOf("/") + 1);
export const PREVIEW_PROJECT_MONOGRAM = PRODUCT_NAME.charAt(0).toUpperCase();
export const PREVIEW_WORKTREE_BRANCH = `${WORKTREE_BRANCH_PREFIX}/mobile-workflows`;
