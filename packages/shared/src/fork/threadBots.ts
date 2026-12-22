import { BOT_INSTRUCTIONS_MAX_LENGTH, type ThreadGroup } from "@t3tools/contracts";

const ID_MAX_LENGTH = 64;
const NAME_MAX_LENGTH = 80;

type Grouped = { readonly group?: ThreadGroup | null | undefined };

/** A bot is a thread group whose threads list under Bots instead of among the user's own. */
export const isBotGroup = (group: ThreadGroup | null | undefined): group is ThreadGroup =>
  group?.bot === true;

export const isBotThread = (thread: Grouped) => isBotGroup(thread.group);

/** The bot with `text` as its instructions, or with none when it is blank. */
export function withBotInstructions(
  { instructions: _, ...bot }: ThreadGroup,
  text: string,
): ThreadGroup {
  const instructions = text.trim().slice(0, BOT_INSTRUCTIONS_MAX_LENGTH).trim();
  return instructions === "" ? bot : { ...bot, instructions };
}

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

/** The group of a thread the bot starts. The bot's instructions are for its main thread alone. */
export const launchedByBot = ({ instructions: _, ...bot }: ThreadGroup): ThreadGroup => ({
  ...bot,
  launched: true,
});

/** What a bot's group holds beyond a plain group's. */
export const botDetails = ({ bot, instructions, launched }: ThreadGroup) => ({
  ...(bot ? { bot } : {}),
  ...(instructions ? { instructions } : {}),
  ...(launched ? { launched } : {}),
});

export type ListedBot<T> = {
  readonly group: ThreadGroup;
  readonly main: T;
  /** Its other threads still at hand, newest first. */
  readonly others: readonly T[];
};

/** The bots among `threads`, by name. */
export function listBots<
  T extends Grouped & {
    readonly createdAt: string;
    readonly archivedAt: string | null;
    readonly settledOverride: "settled" | "active" | null;
  },
>(threads: readonly T[]): ListedBot<T>[] {
  const members = new Map<string, T[]>();
  for (const thread of threads) {
    if (!isBotGroup(thread.group) || thread.archivedAt !== null) continue;
    const known = members.get(thread.group.id);
    if (known) known.push(thread);
    else members.set(thread.group.id, [thread]);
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
      };
    })
    .sort((a, b) => a.group.name.localeCompare(b.group.name));
}
