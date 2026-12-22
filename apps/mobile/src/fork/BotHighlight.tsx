import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { botHighlight, isBotConversation } from "@t3tools/shared/fork/botHighlight";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import { SymbolView } from "../components/ui/AppSymbol";
import { environmentThreadShells } from "../state/threads";

type Shown = {
  /** A reply the person reads for an answer, and whether it still waits on them. */
  readonly mark: "reply" | "asking" | null;
  readonly text: string;
};

/**
 * In a bot's own conversation, each turn's last reply (or one labeled "Result:" or "Question:")
 * gets a thin rule, and a question nobody has answered yet stands out until the person replies.
 * Nothing steps back. Every other thread shows text as it is.
 */
export function useBotHighlight(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  text: string,
  final: boolean,
  createdAt: string,
): Shown {
  const answeredAt = useAtomValue(
    environmentThreadShells.quietThreadShellAtom(scopeThreadRef(environmentId, threadId)),
    (shell) =>
      isBotConversation(shell?.group) ? (shell?.latestUserAuthoredMessageAt ?? "") : null,
  );
  if (answeredAt === null) return { mark: null, text };
  const highlight = botHighlight(text, final);
  if (highlight === null) return { mark: null, text };
  const open =
    highlight.kind === "question" &&
    (!answeredAt || Date.parse(createdAt) > Date.parse(answeredAt));
  return { mark: open ? "asking" : "reply", text: highlight.body };
}

export const botHighlightClassName = (shown: Shown) =>
  shown.mark === null
    ? undefined
    : shown.mark === "asking"
      ? "border-l-2 border-primary pl-3"
      : "border-l-2 border-border pl-3";

export function BotHighlightLabel({ shown }: { shown: Shown }) {
  const gt = useGT();
  if (shown.mark !== "asking") return null;
  return (
    <View className="mb-1 flex-row items-center gap-1.5">
      <SymbolView
        name="questionmark.circle.fill"
        size={13}
        tintColorClassName="accent-primary-text"
      />
      <Text className="font-chrome text-2xs uppercase tracking-[0.8px] text-primary-text">
        {gt`Needs you`}
      </Text>
    </View>
  );
}
