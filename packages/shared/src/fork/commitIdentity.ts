// microcode: the author and committer of commits Microcode writes (checkpoints, handoffs, stack
// rebases). Upstream's addresses belong to T3 Code; nothing matches commits by this identity.
import { PRODUCT_NAME, PUBLIC_APP_ORIGIN } from "../productIdentity.ts";

export const COMMIT_IDENTITY_NAME = PRODUCT_NAME;
export const COMMIT_IDENTITY_EMAIL = `noreply@${new URL(PUBLIC_APP_ORIGIN).hostname}`;

/** Git's author and committer environment for a commit made as the product. */
export const COMMIT_IDENTITY_ENV = {
  GIT_AUTHOR_NAME: COMMIT_IDENTITY_NAME,
  GIT_AUTHOR_EMAIL: COMMIT_IDENTITY_EMAIL,
  GIT_COMMITTER_NAME: COMMIT_IDENTITY_NAME,
  GIT_COMMITTER_EMAIL: COMMIT_IDENTITY_EMAIL,
};
