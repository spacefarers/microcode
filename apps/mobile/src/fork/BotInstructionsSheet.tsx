import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { BOT_INSTRUCTIONS_MAX_LENGTH, type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import {
  botGroup,
  isBotThread,
  listBots,
  withBotInstructions,
} from "@t3tools/shared/fork/threadBots";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { AppText, AppTextInput } from "../components/ui/AppText";
import * as Dialog from "../components/ui/Dialog";
import { FitSheet } from "../components/ui/FitSheet";
import { SheetHeader } from "../components/ui/SheetHeader";
import { changeThreadGroup, changeThreadGroups } from "../features/threads/threadGroupActions";
import { BOT_MOVE_MENU_PREFIX, botMove, botMoveTargets } from "@t3tools/shared/fork/botMoves";
import { appAtomRegistry } from "../state/atom-registry";
import { environmentThreadShells, steadyBotThreadShellsAtom } from "../state/threads";
import { scopedThreadKey } from "../lib/scopedEntities";
import { botActivityShownAtom, toggleBotActivity } from "./botActivity";

/** The bots `thread` can move under, as ids; a string so the menu re-renders only when they change. */
const BOT_ID_SEPARATOR = "\n";
const botTargetIds = (thread: EnvironmentThreadShell, threads: readonly EnvironmentThreadShell[]) =>
  botMoveTargets(thread, listBots(threads))
    .map(({ group }) => group.id)
    .join(BOT_ID_SEPARATOR);

/**
 * The thread menu's bot items: a bot's instructions on its own conversation, a way to make any
 * other thread outside a bot into a new bot, and moves under, between and out of bots.
 */
export function useBotMenuItems(thread: EnvironmentThreadShell | null | undefined) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const targetIds = useAtomValue(steadyBotThreadShellsAtom, (threads) =>
    thread ? botTargetIds(thread, threads) : "",
  );
  const moveItems = (current: EnvironmentThreadShell): AppBarMenuItem[] => {
    const bots = listBots(appAtomRegistry.get(steadyBotThreadShellsAtom));
    const ids = new Set(targetIds.split(BOT_ID_SEPARATOR));
    const targets = bots.filter((bot) => ids.has(bot.group.id));
    const move = (target: (typeof bots)[number] | null) => {
      const planned = botMove(current, target, bots);
      if (planned.kind === "move")
        changeThreadGroups([{ thread: current, group: planned.group }], m);
    };
    return [
      ...(targets.length > 0
        ? [
            {
              id: "bot-move",
              title: gt`Move to bot`,
              icon: "cpu",
              items: targets.map((bot) => ({
                id: `${BOT_MOVE_MENU_PREFIX}${bot.group.id}`,
                title: bot.group.name,
                onPress: () => move(bot),
              })),
            },
          ]
        : []),
      ...(isBotThread(current) && botMove(current, null, bots).kind === "move"
        ? [
            {
              id: "bot-leave",
              title: gt`Move out of bot`,
              icon: "arrow.uturn.backward",
              onPress: () => move(null),
            },
          ]
        : []),
    ];
  };
  const isMain = useAtomValue(
    steadyBotThreadShellsAtom,
    (threads) =>
      !!thread &&
      isBotThread(thread) &&
      listBots(threads).some(
        ({ main }) => main.id === thread.id && main.environmentId === thread.environmentId,
      ),
  );
  const activityShown = useAtomValue(
    botActivityShownAtom,
    (shown) => !!thread && scopedThreadKey(thread.environmentId, thread.id) in shown,
  );
  if (!thread) return [];
  if (!isBotThread(thread))
    return [
      {
        id: "bot-create",
        title: gt`Turn into bot…`,
        icon: "cpu",
        onPress: () =>
          Dialog.prompt({
            title: gt`New bot`,
            message: gt`This thread becomes the bot's conversation. Threads it starts list under Bots, apart from yours.`,
            placeholder: gt`Bot name`,
            initialValue: thread.title,
            confirmText: gt({ context: "verb, creates a bot" })`Create`,
            onConfirm: (name) => {
              const group = botGroup(name);
              if (group) changeThreadGroup(thread, group, m);
            },
          }),
      },
      ...moveItems(thread),
    ] satisfies AppBarMenuItem[];
  if (!isMain) return moveItems(thread);
  return [
    {
      id: "bot-instructions",
      title: gt`Bot instructions`,
      icon: "text.alignleft",
      onPress: () =>
        navigation.navigate("BotInstructions", {
          environmentId: thread.environmentId,
          threadId: thread.id,
        }),
    },
    {
      id: "bot-activity",
      title: activityShown ? gt`Hide activity` : gt`Show activity`,
      icon: "terminal",
      onPress: () =>
        toggleBotActivity({ environmentId: thread.environmentId, threadId: thread.id }),
    },
  ] satisfies AppBarMenuItem[];
}

export function BotInstructionsSheet({
  route,
}: StaticScreenProps<{ environmentId: EnvironmentId; threadId: ThreadId }>) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const [thread] = useState(() =>
    appAtomRegistry
      .get(environmentThreadShells.threadShellsAtom)
      .find(
        (row) =>
          row.id === route.params.threadId && row.environmentId === route.params.environmentId,
      ),
  );
  const group = thread?.group;
  const [text, setText] = useState(group?.instructions ?? "");
  return (
    <FitSheet
      avoidsKeyboard
      keyboardShouldPersistTaps="handled"
      header={
        <SheetHeader
          title={gt`Bot instructions`}
          onCancel={() => navigation.goBack()}
          confirm={{
            label: gt`Save`,
            disabled: !group,
            onPress: () => {
              if (!thread || !group) return;
              changeThreadGroup(thread, withBotInstructions(group, text), m);
              navigation.goBack();
            },
          }}
        />
      }
    >
      <AppText className="text-sm text-foreground-muted">
        {gt`What this bot is for. It already hands work to its own threads.`}
      </AppText>
      <AppTextInput
        accessibilityLabel={gt`Bot instructions`}
        className="min-h-48 rounded-xl bg-subtle px-4 py-3 text-base"
        maxLength={BOT_INSTRUCTIONS_MAX_LENGTH}
        multiline
        textAlignVertical="top"
        value={text}
        onChangeText={setText}
      />
    </FitSheet>
  );
}
