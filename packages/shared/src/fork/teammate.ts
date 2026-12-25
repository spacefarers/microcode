import type { ProjectRow, Subject, ThreadGroup, TrackedRow } from "@t3tools/contracts";

// A teammate's conversation is its messages; what each is about is a mark on the answers, never on
// the asks: one ask may be answered in several places, and nobody files anything by hand.

/** The one bot whose projects are the sidebar, in its own conversation. */
export const isTeammate = (
  group: ThreadGroup | null | undefined,
): group is ThreadGroup & {
  readonly bot: true;
  readonly teammate: true;
  readonly launched?: undefined;
} => group?.bot === true && group.teammate === true && group.launched !== true;

/** A thread the teammate gave work to. */
export const isTeammatesThread = (
  group: ThreadGroup | null | undefined,
): group is ThreadGroup & {
  readonly bot: true;
  readonly teammate: true;
  readonly launched: true;
} => group?.bot === true && group.teammate === true && group.launched === true;

/** A message of the conversation, with only what says where it goes. */
export type Said = {
  readonly id: string;
  /** The message it answers. */
  readonly under?: string | undefined;
  /** An ISO time, so two of them compare as text. */
  readonly at: string;
  readonly about?: string | undefined;
  readonly typedIn?: string | undefined;
};

/** An ask with what was said to it, whenever it came, or something the teammate said by itself. */
export type Exchange<S extends Said> = { readonly head: S; readonly answers: readonly S[] };

/**
 * The conversation by ask, each with its answers under it however late they came. With `scope`, only
 * what is about those subjects: an ask typed on their page with all its answers, and any other ask
 * with the answers that are about them.
 */
export function exchanges<S extends Said>(
  said: readonly S[],
  scope?: ReadonlySet<string>,
): readonly Exchange<S>[] {
  const inOrder = [...said].sort((a, b) => a.at.localeCompare(b.at));
  const heads = new Set(inOrder.flatMap(({ id, under }) => (under === undefined ? [id] : [])));
  const answers = new Map<string, S[]>();
  const shown: Exchange<S>[] = [];
  for (const one of inOrder) {
    // An answer to a message that is gone stands by itself.
    if (one.under === undefined || !heads.has(one.under)) {
      shown.push({ head: one, answers: [] });
      continue;
    }
    const known = answers.get(one.under);
    if (known) known.push(one);
    else answers.set(one.under, [one]);
  }
  const isIn = (subject: string | undefined) => subject !== undefined && scope!.has(subject);
  return shown.flatMap(({ head }) => {
    const all = answers.get(head.id) ?? [];
    if (scope === undefined || isIn(head.typedIn)) return [{ head, answers: all }];
    const about = all.filter((one) => isIn(one.about));
    return about.length > 0 || isIn(head.about) ? [{ head, answers: about }] : [];
  });
}

/** Finished or changed things beside the rest; more of them are on the project's page. */
const OTHERS_LISTED = 3;

/**
 * What the sidebar lists under a project: everything that needs the person or that a thread is on,
 * and the latest few that changed. They keep their order, so a row changes in place.
 */
export function listedThings({ tracked }: Pick<ProjectRow, "tracked">): readonly TrackedRow[] {
  const others = tracked
    .filter(({ activity, fresh }) => activity === undefined && fresh)
    .sort((a, b) => Number(b.unread) - Number(a.unread) || b.at.localeCompare(a.at))
    .slice(0, OTHERS_LISTED);
  return tracked.filter((row) => row.activity !== undefined || others.includes(row));
}

/** Two letters that stand for a project beside its name. */
export function initials(title: string): string {
  const words = title.match(/[\p{L}\p{N}]+/gu) ?? [];
  const letters = words.length > 1 ? words.slice(0, 2).map((word) => [...word][0]!) : [];
  return (
    letters.length > 0 ? letters.join("") : [...(words[0] ?? "")].slice(0, 2).join("")
  ).toUpperCase();
}

/** The subject that stands for this one now, after any merges. */
export function current(subjects: ReadonlyMap<string, Subject>, id: string): Subject | undefined {
  let subject = subjects.get(id);
  for (let steps = 0; subject?.mergedInto !== undefined && steps < subjects.size; steps++)
    subject = subjects.get(subject.mergedInto);
  return subject;
}

/** Everything a page is about: a tracked thing, or a project with all in it, and what merged in. */
export function scopeOf(subjects: ReadonlyMap<string, Subject>, id: string): ReadonlySet<string> {
  const scope = new Set<string>();
  for (const subject of subjects.values()) {
    const now = current(subjects, subject.id);
    if (now === undefined) continue;
    const project = now.projectId === undefined ? undefined : current(subjects, now.projectId)?.id;
    if (now.id === id || project === id) scope.add(subject.id);
  }
  return scope;
}

const STOPWORDS = new Set(
  "a an and for from in into of on or the to with about my your our".split(" "),
);
const titleWords = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter((word) => word !== "" && !STOPWORDS.has(word))
    .map((word) => (word.length > 4 ? word.replace(/(?:ing|ed|es|s)$/, "") : word));

export const sameTitle = (a: string, b: string) => {
  const words = titleWords(a).join(" ");
  return words !== "" && words === titleWords(b).join(" ");
};

/** Whether two titles are so close that a list of both would not say which is which. */
export function closeTitles(a: string, b: string): boolean {
  const left = new Set(titleWords(a));
  const right = new Set(titleWords(b));
  if (left.size === 0 || right.size === 0) return false;
  const shared = [...left].filter((word) => right.has(word)).length;
  return shared / (left.size + right.size - shared) >= 0.5;
}
