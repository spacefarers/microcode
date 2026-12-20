// microcode: in-app "Learn more" links open the fork's user docs, not upstream's (which name `t3`
// and ~/.t3). Import-free beyond productIdentity so packages/contracts can load it.
import { RELEASE_REPOSITORY_URL } from "../productIdentity.ts";

/** A page under docs/user, e.g. `userDocsUrl("faq.md", "some-heading")`. */
export const userDocsUrl = (page: string, anchor?: string): string =>
  `${RELEASE_REPOSITORY_URL}/blob/main/docs/user/${page}${anchor ? `#${anchor}` : ""}`;
