import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  botHighlight,
  isBotConversation,
  type BotHighlightKind,
} from "@t3tools/shared/fork/botHighlight";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import { SymbolView } from "../components/ui/AppSymbol";
import { cn } from "../lib/cn";
import { environmentThreadShells } from "../state/threads";

type Shown = {
  readonly kind: BotHighlightKind | null;
  readonly quiet: boolean;
  readonly text: string;
};

/**
 * In a bot's own conversation, each turn's last reply and anything labeled "Result:" or
 * "Question:" stand out, and the rest (acknowledgements, progress) steps back. Every other thread
 * shows text as it is.
 */
export function useBotHighlight(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  text: string,
  final: boolean,
) {
  const bot = useAtomValue(
    environmentThreadShells.quietThreadShellAtom(scopeThreadRef(environmentId, threadId)),
    (shell) => isBotConversation(shell?.group),
  );
  if (!bot) return { kind: null, quiet: false, text } satisfies Shown;
  const highlight = botHighlight(text, final);
  return (
    highlight
      ? { kind: highlight.kind, quiet: false, text: highlight.body }
      : { kind: null, quiet: true, text }
  ) satisfies Shown;
}

export const botHighlightClassName = (shown: Shown) =>
  shown.quiet
    ? "opacity-60"
    : shown.kind === null
      ? undefined
      : cn(
          "my-1 rounded-2xl border bg-card px-3 pt-2.5 pb-3",
          shown.kind === "question" ? "border-primary" : "border-border",
        );

export function BotHighlightLabel({ shown }: { shown: Shown }) {
  const gt = useGT();
  if (shown.kind === null) return null;
  const question = shown.kind === "question";
  return (
    <View className="mb-1.5 flex-row items-center gap-1.5">
      <SymbolView
        name={question ? "questionmark.circle.fill" : "checkmark.circle"}
        size={13}
        tintColorClassName={question ? "accent-primary-text" : "accent-foreground"}
      />
      <Text
        className={cn(
          "font-chrome text-2xs uppercase tracking-[0.8px]",
          question ? "text-primary-text" : "text-foreground",
        )}
      >
        {question ? gt`Needs you` : gt`Result`}
      </Text>
    </View>
  );
}
