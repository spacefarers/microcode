import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { BOT_INSTRUCTIONS_MAX_LENGTH, type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import { isBotThread, listBots, withBotInstructions } from "@t3tools/shared/fork/threadBots";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { FitSheet } from "../components/ui/FitSheet";
import { SheetHeader } from "../components/ui/SheetHeader";
import { changeThreadGroup } from "../features/threads/threadGroupActions";
import { appAtomRegistry } from "../state/atom-registry";
import { environmentThreadShells, steadyBotThreadShellsAtom } from "../state/threads";

/** The thread menu's way to a bot's instructions, on the bot's own conversation only. */
export function useBotMenuItems(thread: EnvironmentThreadShell | null | undefined) {
  const gt = useGT();
  const navigation = useNavigation();
  const isMain = useAtomValue(
    steadyBotThreadShellsAtom,
    (threads) =>
      !!thread &&
      isBotThread(thread) &&
      listBots(threads).some(
        ({ main }) => main.id === thread.id && main.environmentId === thread.environmentId,
      ),
  );
  if (!thread || !isMain) return [];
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
