import type { MenuAction } from "@react-native-menu/menu";
import {
  type EnvironmentThreadShell,
  threadRuntimeCanArchive,
} from "@t3tools/client-runtime/state/models";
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

import { useThreadListActions } from "../features/home/useThreadListActions";
import { changeThreadGroups } from "../features/threads/threadGroupActions";
import { appAtomRegistry } from "../state/atom-registry";
import { readEnvironmentScope } from "../state/session";
import { environmentThreadShells } from "../state/threads";

type Thread = EnvironmentThreadShell;
type Bot = ListedBot<Thread>;

/** Every thread under the group, including ones a filter or the archive hides. */
const membersOf = (groupId: string) =>
  appAtomRegistry
    .get(environmentThreadShells.threadShellsAtom)
    .filter((thread) => thread.group?.id === groupId);

const finishedOf = (bot: Bot) =>
  bot.others.filter((thread) => threadRuntimeCanArchive(thread.runtime));

/** The bot's own long-press menu, the same actions in the same order as on web. */
export function useBotMenu() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const actions = useThreadListActions();

  const menu = (bot: Bot): MenuAction[] => {
    const finished = finishedOf(bot).length;
    const disabled = !readEnvironmentScope(bot.main.environmentId, AuthOrchestrationOperateScope);
    const item = (id: BotMenuAction): MenuAction => {
      const base = (title: string, image: string, destructive = false): MenuAction => ({
        id,
        title,
        image,
        attributes: { disabled, destructive },
      });
      switch (id) {
        case "rename":
          return base(gt`Rename…`, "pencil");
        case "instructions":
          return base(gt`Bot instructions`, "text.alignleft");
        case "pin":
          return base(gt`Pin to top`, "pin");
        case "unpin":
          return base(gt`Unpin`, "pin.slash");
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
    return botMenu(bot, finished).map((section, index) => ({
      id: `section:${index}`,
      title: "",
      displayInline: true,
      subactions: section.map(item),
    }));
  };

  const run = (bot: Bot, action: string) => {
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
