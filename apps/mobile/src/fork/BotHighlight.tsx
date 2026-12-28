import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { BotQuestion, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { botHighlight, isBotConversation, openQuestionOf } from "@t3tools/shared/fork/botHighlight";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import { SymbolView } from "../components/ui/AppSymbol";
import { environmentThreadShells } from "../state/threads";
import { DismissBotQuestion } from "./DismissBotQuestion";

type Shown = {
  /** It asks something that still waits on the person. */
  readonly asking: boolean;
  readonly text: string;
  /** The question on the server's list, which the person can dismiss. */
  readonly listed?: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly question: BotQuestion;
  };
};

/**
 * In a bot's own conversation a question stands out for as long as it waits on the person, and the
 * "Result:" or "Question:" label a bot writes is left out. Every other thread shows text as it is.
 */
export function useBotHighlight(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  text: string,
  message: { readonly id: string; readonly createdAt: string },
): Shown {
  const waits = useAtomValue(
    environmentThreadShells.quietThreadShellAtom(scopeThreadRef(environmentId, threadId)),
    (shell) =>
      shell && isBotConversation(shell.group) ? openQuestionOf(shell, message) : undefined,
  );
  if (waits === undefined) return { asking: false, text };
  const highlight = botHighlight(text);
  if (highlight === null) return { asking: false, text };
  if (highlight.kind !== "question" || waits === null)
    return { asking: false, text: highlight.body };
  return {
    asking: true,
    text: highlight.body,
    ...(waits === true ? {} : { listed: { environmentId, threadId, question: waits } }),
  };
}

export const botHighlightClassName = (shown: Shown) =>
  shown.asking ? "border-l-2 border-primary pl-3" : undefined;

export function BotHighlightLabel({ shown }: { shown: Shown }) {
  const gt = useGT();
  if (!shown.asking) return null;
  return (
    <View className="mb-1 flex-row items-center gap-1.5">
      <SymbolView
        name="questionmark.circle.fill"
        size={13}
        tintColorClassName="accent-primary-text"
      />
      <Text className="font-chrome text-2xs uppercase tracking-[0.8px] text-primary-text">
        {gt`Waiting on you`}
      </Text>
      {shown.listed ? <DismissBotQuestion {...shown.listed} /> : null}
    </View>
  );
}
