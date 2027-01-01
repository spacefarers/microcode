/** microcode: read this build's changelog from git history since the previous Microcode tag. */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Build configs resolve git history before an Effect runtime exists.
import * as NodeChildProcess from "node:child_process";

import {
  EMPTY_RELEASE_CHANGELOG,
  releaseChangelogFromSubjects,
  type ReleaseChangelog,
} from "../../packages/shared/src/fork/releaseChangelog.ts";

function git(cwd: string, args: readonly string[]): string {
  return NodeChildProcess.execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

export function readReleaseChangelog(cwd: string, version: string): ReleaseChangelog {
  try {
    const id = git(cwd, ["rev-parse", "HEAD"]);
    const tags = git(cwd, ["tag", "--sort=-v:refname", "-l", "v*-microcode.*"])
      .split("\n")
      .map((tag) => tag.trim())
      .filter(Boolean);
    let previous = tags[0];
    if (previous && git(cwd, ["rev-parse", `${previous}^{commit}`]) === id) previous = tags[1];
    const subjects = git(cwd, [
      "log",
      previous ? `${previous}..HEAD` : "-12",
      "--pretty=%s",
      "--no-merges",
    ])
      .split("\n")
      .map((subject) => subject.trim())
      .filter(Boolean);
    return releaseChangelogFromSubjects(id, version, subjects);
  } catch {
    return { ...EMPTY_RELEASE_CHANGELOG, version };
  }
}
