import type { MenuAction } from "@react-native-menu/menu";
import {
  type EnvironmentThreadShell,
  threadRuntimeCanArchive,
} from "@t3tools/client-runtime/state/models";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { planBotMove } from "@t3tools/client-runtime/state/bot-order";
import { AuthOrchestrationOperateScope, type ThreadGroup } from "@t3tools/contracts";
import {
  asBotGroup,
  asPlainGroup,
  botMenu,
  type BotMenuAction,
  type ListedBot,
} from "@t3tools/shared/fork/threadBots";
import { useNavigation } from "@react-navigation/native";
import { type M, part, plural, useGT, useMessages } from "gt-react-native";

import { useAtomValue } from "@effect/atom-react";
import { useThreadListActions } from "../features/home/useThreadListActions";
import { changeThreadGroups } from "../features/threads/threadGroupActions";
import { appAtomRegistry } from "../state/atom-registry";
import { readEnvironmentScope } from "../state/session";
import { environmentServerConfigsAtom } from "../state/server";
import { environmentThreadShells, threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import {
  botNotificationSubmenu,
  runBotNotificationAction,
  supportsBotNotifications,
} from "./botNotificationActions";
import { useDismissBotQuestions } from "./botQuestions";

type Thread = EnvironmentThreadShell;
type Bot = ListedBot<Thread>;

/** Thread rows' Move up and Move down, for a bot's place among the bots. */
const MOVES = { "move-up": "up", "move-down": "down" } as const;

/** Every thread under the group, including ones a filter or the archive hides. */
const membersOf = (groupId: string) =>
  appAtomRegistry
    .get(environmentThreadShells.threadShellsAtom)
    .filter((thread) => thread.group?.id === groupId);

const finishedOf = (bot: Bot) =>
  bot.others.filter((thread) => threadRuntimeCanArchive(thread.runtime));

const questionsOf = (bot: Bot) => (bot.group.questions ?? []).map(({ at }) => at);

/** Whether the person read the bot's last reply, or null while it has none to read. */
const replyRead = (main: Thread) =>
  main.latestRun?.completedAt ? !hasUnseenCompletion(main) : null;

/** The bot's own long-press menu, the same actions in the same order as on web. */
export function useBotMenu() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const actions = useThreadListActions();
  const visit = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  const serverConfigs = useAtomValue(environmentServerConfigsAtom);
  const markUnread = useAtomCommand(threadEnvironment.markUnread, { reportFailure: false });
  const reorderActive = useAtomCommand(threadEnvironment.reorderActive);
  const dismissQuestions = useDismissBotQuestions();

  /** `bots` is the list the bot is in, for its Move up and Move down. */
  const menu = (bot: Bot, bots: readonly Bot[]): MenuAction[] => {
    const finished = finishedOf(bot).length;
    const serverConfig = serverConfigs.get(bot.main.environmentId);
    const disabled = !readEnvironmentScope(bot.main.environmentId, AuthOrchestrationOperateScope);
    const item = (id: BotMenuAction): MenuAction => {
      const base = (title: string, image: string, destructive = false): MenuAction => ({
        id,
        title,
        image,
        // Read markers are the person's own, so read-only clients keep them.
        attributes: {
          disabled: disabled && id !== "mark-read" && id !== "mark-unread",
          destructive,
        },
      });
      switch (id) {
        case "rename":
          return base(gt`Rename…`, "pencil");
        case "instructions":
          return base(gt`Bot instructions`, "text.alignleft");
        case "notifications":
          return {
            id,
            title: gt`Notifications`,
            image: "bell",
            subactions: serverConfig
              ? botNotificationSubmenu(
                  bot.main.environmentId,
                  serverConfig.settings.botNotifications,
                  bot.group.id,
                  m,
                )
              : [],
          };
        case "pin":
          return base(gt`Pin to top`, "pin");
        case "unpin":
          return base(gt`Unpin`, "pin.slash");
        case "mark-read":
          return base(gt`Mark read`, "checkmark.circle");
        case "mark-unread":
          return base(gt`Mark unread`, "envelope.badge");
        case "dismiss-questions":
          return base(
            gt`Dismiss ${plural(
              { count: questionsOf(bot).length },
              {
                one: part`open question`,
                other: part`${{ count: questionsOf(bot).length }} open questions`,
              },
            )}`,
            "xmark.circle",
          );
        case "archive-finished":
          return base(
            gt`Archive ${plural(
              { count: finished },
              {
                one: part`finished thread`,
                other: part`${{ count: finished }} finished threads`,
              },
            )}`,
            "checkmark.circle",
          );
        case "archive":
          return base(gt`Archive bot`, "archivebox");
        case "unarchive":
          return base(gt`Unarchive bot`, "arrow.uturn.backward");
        case "to-group":
          return base(gt`Make a regular group`, "list.bullet.indent");
        case "delete":
          return base(gt`Delete bot…`, "trash", true);
      }
    };
    const moves: MenuAction[] = [
      { id: "move-up", title: gt`Move up`, image: "arrow.up" },
      { id: "move-down", title: gt`Move down`, image: "arrow.down" },
    ].map((action) => ({
      ...action,
      attributes: {
        disabled:
          disabled ||
          planBotMove(bots, bot.group.id, MOVES[action.id as keyof typeof MOVES]) === null,
      },
    }));
    const sections = botMenu(bot, finished, replyRead(bot.main)).map(
      (section, index): MenuAction => ({
        id: `section:${index}`,
        title: "",
        displayInline: true,
        subactions: section
          .filter((id) => id !== "notifications" || supportsBotNotifications(serverConfig))
          .map(item),
      }),
    );
    // Moves sit with the first section's pin, which also places the bot.
    return [
      { ...sections[0]!, subactions: [...sections[0]!.subactions!, ...moves] },
      ...sections.slice(1),
    ];
  };

  const run = (bot: Bot, action: string, bots: readonly Bot[]) => {
    if (runBotNotificationAction(bot.main.environmentId, bot.group.id, action)) return;
    if (action in MOVES) {
      const writes = planBotMove(bots, bot.group.id, MOVES[action as keyof typeof MOVES]) ?? [];
      void (async () => {
        for (const { main, orderKey } of writes) {
          const result = await reorderActive({
            environmentId: main.environmentId,
            input: { threadId: main.id, orderKey },
          });
          if (result._tag === "Failure") return;
        }
      })();
      return;
    }
    switch (action as BotMenuAction) {
      case "rename":
        navigation.navigate("ThreadGroupEdit", bot.group);
        return;
      case "instructions":
        navigation.navigate("BotInstructions", {
          environmentId: bot.main.environmentId,
          threadId: bot.main.id,
        });
        return;
      case "pin":
        void actions.pinThread(bot.main);
        return;
      case "unpin":
        void actions.unpinThread(bot.main);
        return;
      case "mark-read":
        void visit({
          environmentId: bot.main.environmentId,
          input: { threadId: bot.main.id, visitedAt: new Date().toISOString() },
        });
        return;
      case "mark-unread":
        void markUnread({
          environmentId: bot.main.environmentId,
          input: { threadId: bot.main.id },
        });
        return;
      case "dismiss-questions":
        void dismissQuestions(bot.main.environmentId, bot.main.id, questionsOf(bot));
        return;
      case "archive-finished":
        void actions.settleThreads(finishedOf(bot));
        return;
      case "archive":
        void actions.settleThread(bot.main);
        return;
      case "unarchive":
        void actions.unsettleThread(bot.main);
        return;
      case "to-group":
        changeThreadGroups(
          membersOf(bot.group.id).map((thread) => ({
            thread,
            group: asPlainGroup(thread.group!),
          })),
          m,
        );
        return;
      case "delete":
        actions.confirmDeleteThreads(membersOf(bot.group.id));
        return;
    }
  };

  return { menu, run };
}

export const TURN_INTO_BOT_ACTION = "group:turn-into-bot";

/** A group heading's way back to being a bot after "Make a regular group". */
export const turnIntoBotAction = (title: string, disabled: boolean): MenuAction => ({
  id: TURN_INTO_BOT_ACTION,
  title,
  image: "cpu",
  attributes: { disabled },
});

export function turnIntoBot(group: ThreadGroup, m: M) {
  changeThreadGroups(
    membersOf(group.id).map((thread) => ({ thread, group: asBotGroup(thread.group!) })),
    m,
  );
}
