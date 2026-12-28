import {
  BOT_INSTRUCTIONS_MAX_LENGTH,
  type BotPage,
  type BotQuestion,
  type ThreadGroup,
} from "@t3tools/contracts";

const ID_MAX_LENGTH = 64;
const NAME_MAX_LENGTH = 80;

type Grouped = { readonly group?: ThreadGroup | null | undefined };

/** A bot is a thread group whose threads list under Bots instead of among the user's own. */
export const isBotGroup = (group: ThreadGroup | null | undefined): group is ThreadGroup =>
  group?.bot === true;

export const isBotThread = (thread: Grouped) => isBotGroup(thread.group);

/** The name is a UI convention. Its conversation, even after a rename, keeps its own id. */
export const PRIMARY_BOT_NAME = "Mini Michael";
export const isPrimaryBot = (group: ThreadGroup | null | undefined) =>
  isBotGroup(group) &&
  !group.launched &&
  group.name.normalize("NFKC").trim().toLowerCase() === PRIMARY_BOT_NAME.toLowerCase();

export const isHiddenPrimaryBot = (thread: Grouped, hidePrimaryBot: boolean) =>
  hidePrimaryBot && isPrimaryBot(thread.group);

/** The bot with `text` as its instructions, or with none when it is blank. */
export function withBotInstructions(
  { instructions: _, ...bot }: ThreadGroup,
  text: string,
): ThreadGroup {
  const instructions = text.trim().slice(0, BOT_INSTRUCTIONS_MAX_LENGTH).trim();
  return instructions === "" ? bot : { ...bot, instructions };
}

/** The list shows a bot's own conversation once, apart from its work. */
export const isBotChat = (thread: Grouped) => isBotThread(thread) && !thread.group?.launched;
export const botThreadTitle = (thread: Grouped & { readonly title: string }) =>
  !isBotGroup(thread.group)
    ? thread.title
    : isBotChat(thread)
      ? isPrimaryBot(thread.group)
        ? PRIMARY_BOT_NAME
        : thread.group.name
      : `${thread.group.name} · ${thread.title}`;

/** The bot named `name`, or null when the name is blank. One name is one bot, on every surface. */
export function botGroup(name: string, icon?: ThreadGroup["icon"]): ThreadGroup | null {
  const shown = name
    .replace(/\p{Cc}/gu, " ")
    .trim()
    .slice(0, NAME_MAX_LENGTH)
    .trim();
  if (shown.length === 0) return null;
  const slug = Array.from(shown.normalize("NFKC").toLowerCase(), (character) =>
    /[a-z0-9]/.test(character)
      ? character
      : /[\p{L}\p{N}\p{S}]/u.test(character)
        ? character.codePointAt(0)!.toString(16)
        : "-",
  )
    .join("")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return {
    id: `bot-${slug || "unnamed"}`.slice(0, ID_MAX_LENGTH),
    name: shown,
    ...(icon ? { icon } : {}),
    bot: true,
  };
}

/**
 * The conversation that launches a bot's other threads: its oldest, as a script can add several.
 * On a machine that only runs threads for a bot elsewhere, every one is launched.
 */
export function botMain<T extends Grouped & { readonly createdAt: string }>(
  members: readonly T[],
): T | undefined {
  const byAge = [...members].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return byAge.find((thread) => thread.group?.launched !== true) ?? byAge[0];
}

/**
 * The owning bot's conversation for a bot-launched worker thread in the same environment, or
 * undefined when the worker has no loaded non-deleted bot chat here.
 */
export function botParentChat<
  T extends Grouped & {
    readonly id: string;
    readonly environmentId?: string | undefined;
    readonly createdAt: string;
    readonly archivedAt?: string | null | undefined;
  },
>(
  worker:
    | (Grouped & {
        readonly id: string;
        readonly environmentId?: string | undefined;
      })
    | null
    | undefined,
  threads: readonly T[],
): T | undefined {
  if (!worker || !isBotGroup(worker.group) || worker.group.launched !== true) return undefined;
  const groupId = worker.group.id;
  let oldest: T | undefined;
  for (const candidate of threads) {
    if (
      candidate.id === worker.id ||
      candidate.environmentId !== worker.environmentId ||
      candidate.archivedAt != null ||
      !isBotChat(candidate) ||
      candidate.group?.id !== groupId
    ) {
      continue;
    }
    if (oldest === undefined || candidate.createdAt.localeCompare(oldest.createdAt) < 0) {
      oldest = candidate;
    }
  }
  return oldest;
}

/** The group of a thread the bot starts. The bot's instructions are for its main thread alone. */
export const launchedByBot = ({
  instructions: _,
  adoptedAt: __,
  ...bot
}: ThreadGroup): ThreadGroup => ({
  ...withBotStampsOf(bot, null),
  launched: true,
});

/** What a bot's group holds beyond a plain group's. */
export const botDetails = ({
  bot,
  instructions,
  launched,
  askedAt,
  questions,
  questionsReadTo,
  adoptedAt,
  page,
}: ThreadGroup) => ({
  ...(bot ? { bot } : {}),
  ...(instructions ? { instructions } : {}),
  ...(launched ? { launched } : {}),
  ...(askedAt ? { askedAt } : {}),
  ...(questions ? { questions } : {}),
  ...(questionsReadTo ? { questionsReadTo } : {}),
  ...(adoptedAt ? { adoptedAt } : {}),
  ...(page ? { page } : {}),
});

type Asking = {
  readonly group?: ThreadGroup | null | undefined;
  readonly latestUserAuthoredMessageAt?: string | null | undefined;
};

/**
 * The questions a bot still waits on the person for, oldest first. Nothing said later closes one:
 * the person often writes about something else first. The bot closes it, or the person dismisses it.
 */
export const openBotQuestions = ({ group }: Asking): readonly BotQuestion[] =>
  isBotGroup(group) ? (group.questions ?? []) : [];

/** When the bot last asked, while any question is open. It stays the same as others close. */
export function openBotQuestion(main: Asking): string | null {
  // A plain group keeps the stamps for when it is a bot again.
  if (!isBotGroup(main.group)) return null;
  const { askedAt, questions } = main.group;
  if (!askedAt || questions !== undefined) return questions?.length ? (askedAt ?? null) : null;
  // An older server stamps only its latest question, and any message from the person answers that.
  const answeredAt = main.latestUserAuthoredMessageAt;
  return answeredAt && Date.parse(answeredAt) >= Date.parse(askedAt) ? null : askedAt;
}

/** The bot with these open questions. An empty list says that none is open, unlike no list. */
export function withBotQuestions(
  { askedAt: _, ...group }: ThreadGroup,
  questions: readonly BotQuestion[],
): ThreadGroup {
  const questionsReadTo = questions.reduce(
    (latest, { at }) => (at > latest ? at : latest),
    group.questionsReadTo ?? "",
  );
  return {
    ...group,
    questions: [...questions],
    ...(questionsReadTo === "" ? {} : { questionsReadTo }),
    ...(questions.length === 0 ? {} : { askedAt: questionsReadTo }),
  };
}

/**
 * The bot's urgent ask while it still waits, or null. Anything the person wrote since answers it;
 * silencing it does not.
 */
export function openBotPage(main: {
  readonly group?: ThreadGroup | null | undefined;
  readonly latestUserAuthoredMessageAt?: string | null | undefined;
}): BotPage | null {
  const page = main.group?.page;
  if (!page) return null;
  const answeredAt = main.latestUserAuthoredMessageAt;
  return answeredAt && Date.parse(answeredAt) >= Date.parse(page.at) ? null : page;
}

/** Commands that change a bot's stamps. They fail when a stamp changed since it was read. */
export const BOT_STAMP_COMMAND = "server:bot-stamp:";

/** Whether two versions of a group carry the same questions and page, which the server stamps. */
export const sameBotStamps = (
  a: ThreadGroup | null | undefined,
  b: ThreadGroup | null | undefined,
) =>
  a?.askedAt === b?.askedAt &&
  JSON.stringify(a?.questions) === JSON.stringify(b?.questions) &&
  JSON.stringify(a?.page) === JSON.stringify(b?.page);

/** `group` with the stamps `current` carries, whatever a client wrote back from an older read. */
export function withBotStampsOf(
  { askedAt: _, questions: __, questionsReadTo: ___, page: ____, ...group }: ThreadGroup,
  current: ThreadGroup | null | undefined,
): ThreadGroup {
  const { askedAt, questions, questionsReadTo, page } = current ?? {};
  return {
    ...group,
    ...(askedAt ? { askedAt } : {}),
    ...(questions ? { questions } : {}),
    ...(questionsReadTo ? { questionsReadTo } : {}),
    ...(page ? { page } : {}),
  };
}

export type ListedBot<T> = {
  readonly group: ThreadGroup;
  readonly main: T;
  /** Its other threads still at hand, newest first. */
  readonly others: readonly T[];
  /** The person archived the bot's main thread, so it lists last and takes no shortcut. */
  readonly archived: boolean;
};

type OrderedMain = {
  readonly pinnedAt?: string | null | undefined;
  /** Where the person placed the bot. Archiving clears it, as it does a thread's. */
  readonly activeOrderKey?: string | null | undefined;
};

/** Which run of the list a bot moves within: pinned or not, while archived bots stay put. */
export const botTier = (bot: ListedBot<OrderedMain>) =>
  bot.archived || isPrimaryBot(bot.group) ? null : bot.main.pinnedAt ? "pinned" : "active";

/**
 * Pinned bots first, then the rest; archived bots last. Within each, bots the person placed keep
 * their place, and the others (new, unarchived, never moved) follow, pinned by pin time, the rest
 * by name. Activity never moves a bot.
 */
const botOrder = <T extends OrderedMain>(a: ListedBot<T>, b: ListedBot<T>) => {
  const keyA = a.archived ? null : (a.main.activeOrderKey ?? null);
  const keyB = b.archived ? null : (b.main.activeOrderKey ?? null);
  return (
    Number(a.archived) - Number(b.archived) ||
    Number(isPrimaryBot(b.group)) - Number(isPrimaryBot(a.group)) ||
    Number(!a.main.pinnedAt) - Number(!b.main.pinnedAt) ||
    Number(keyA === null) - Number(keyB === null) ||
    (keyA !== null && keyB !== null && keyA !== keyB ? (keyA < keyB ? -1 : 1) : 0) ||
    (a.main.pinnedAt ?? "").localeCompare(b.main.pinnedAt ?? "") ||
    a.group.name.localeCompare(b.group.name) ||
    a.group.id.localeCompare(b.group.id)
  );
};

/** The bots among `threads`, in the order above. */
export function listBots<
  T extends Grouped &
    OrderedMain & {
      readonly createdAt: string;
      readonly archivedAt: string | null;
      readonly settledOverride: "settled" | "active" | null;
    },
>(threads: readonly T[]): ListedBot<T>[] {
  const members = new Map<string, T[]>();
  for (const thread of threads) {
    if (!isBotGroup(thread.group) || thread.archivedAt !== null) continue;
    const key = `${"environmentId" in thread ? thread.environmentId : ""}:${thread.group.id}`;
    const known = members.get(key);
    if (known) known.push(thread);
    else members.set(key, [thread]);
  }
  return [...members.values()]
    .map((unordered) => {
      const main = botMain(unordered)!;
      return {
        group: main.group!,
        main,
        others: unordered
          .filter((thread) => thread !== main && thread.settledOverride !== "settled")
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        archived: main.settledOverride === "settled",
      };
    })
    .sort(botOrder);
}

export type BotMenuAction =
  | "rename"
  | "instructions"
  | "notifications"
  | "pin"
  | "unpin"
  | "mark-read"
  | "mark-unread"
  | "dismiss-questions"
  | "archive-finished"
  | "archive"
  | "unarchive"
  | "to-group"
  | "delete";

/**
 * A bot's right-click menu, most used first, in sections. `finished` counts the threads it
 * started that are no longer running; `read` is whether its last reply was read, or null while
 * it has none. An older server keeps no list of questions, so it has none to dismiss. Each action's reverse sits in the same place.
 */
export function botMenu(
  bot: ListedBot<{ readonly pinnedAt?: string | null | undefined }>,
  finished: number,
  read: boolean | null = null,
): BotMenuAction[][] {
  return [
    [
      "rename",
      "instructions",
      "notifications",
      bot.main.pinnedAt ? "unpin" : "pin",
      ...(read === null ? [] : [read ? ("mark-unread" as const) : ("mark-read" as const)]),
    ],
    [
      ...((bot.group.questions?.length ?? 0) > 0 ? ["dismiss-questions" as const] : []),
      ...(finished > 0 ? ["archive-finished" as const] : []),
      bot.archived ? "unarchive" : "archive",
    ],
    ["to-group", "delete"],
  ];
}

/** The same threads as a plain group, keeping what turning it back into a bot needs. */
export const asPlainGroup = ({ bot: _, ...group }: ThreadGroup): ThreadGroup => group;

/** A plain group made a bot again, instructions and all. */
export const asBotGroup = (group: ThreadGroup): ThreadGroup => ({ ...group, bot: true });
