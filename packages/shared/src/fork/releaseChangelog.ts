/** microcode: turn release commit subjects into the short bullets shown after an update. */

const SKIP_SUBJECT = /^(ci|chore|docs|test|style|build)(\(|:|!)|(^merge )/i;
const CONVENTIONAL_PREFIX = /^[a-z]+(?:\([^)]+\))?!?:\s*/i;
const RELEASE_CHANGELOG_BULLET_LIMIT = 8;

export type ReleaseChangelog = {
  readonly id: string;
  readonly version: string;
  readonly bullets: readonly string[];
  readonly remaining: number;
};

function changelogBulletFromSubject(subject: string): string | null {
  const trimmed = subject.trim();
  if (!trimmed || SKIP_SUBJECT.test(trimmed)) return null;
  const body = trimmed.replace(CONVENTIONAL_PREFIX, "").trim();
  if (!body) return null;
  return body.charAt(0).toUpperCase() + body.slice(1);
}

export function releaseChangelogFromSubjects(
  id: string,
  version: string,
  subjects: readonly string[],
  limit = RELEASE_CHANGELOG_BULLET_LIMIT,
): ReleaseChangelog {
  const bullets: string[] = [];
  const seen = new Set<string>();
  for (const subject of subjects) {
    const bullet = changelogBulletFromSubject(subject);
    if (!bullet || seen.has(bullet)) continue;
    seen.add(bullet);
    bullets.push(bullet);
  }
  return {
    id,
    version,
    bullets: bullets.slice(0, limit),
    remaining: Math.max(0, bullets.length - limit),
  };
}

export const EMPTY_RELEASE_CHANGELOG: ReleaseChangelog = {
  id: "",
  version: "",
  bullets: [],
  remaining: 0,
};
