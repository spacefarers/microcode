import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  botHighlight,
  isBotConversation,
  type BotHighlightKind,
} from "@t3tools/shared/fork/botHighlight";
import { T } from "gt-react";
import { CheckIcon, CircleHelpIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { useQuietThreadShellSelector } from "../state/entities";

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
  threadRef: ScopedThreadRef | null,
  text: string,
  final: boolean,
): Shown {
  const bot = useQuietThreadShellSelector(threadRef, (shell) => isBotConversation(shell?.group));
  if (!bot) return { kind: null, quiet: false, text };
  const highlight = botHighlight(text, final);
  return highlight
    ? { kind: highlight.kind, quiet: false, text: highlight.body }
    : { kind: null, quiet: true, text };
}

export const botHighlightClass = (shown: Shown) =>
  shown.quiet
    ? "opacity-60 transition-opacity duration-150 hover:opacity-100 focus-within:opacity-100"
    : shown.kind === null
      ? null
      : cn(
          "rounded-xl border bg-card px-3.5! pt-2.5! pb-2.5! shadow-xs",
          shown.kind === "question" ? "border-primary/60" : "border-foreground/20",
        );

export function BotHighlightLabel({ shown }: { shown: Shown }) {
  if (shown.kind === null) return null;
  const question = shown.kind === "question";
  const Icon = question ? CircleHelpIcon : CheckIcon;
  return (
    <div
      data-bot-highlight={shown.kind}
      className={cn(
        "mb-1.5 flex items-center gap-1.5 font-mono text-2xs uppercase tracking-wider",
        question ? "text-primary" : "text-foreground",
      )}
    >
      <Icon aria-hidden className="size-3.5 stroke-2" />
      {question ? <T>Needs you</T> : <T>Result</T>}
    </div>
  );
}
