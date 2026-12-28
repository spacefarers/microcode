import type { BotQuestion, ScopedThreadRef } from "@t3tools/contracts";
import { botHighlight, isBotConversation, openQuestionOf } from "@t3tools/shared/fork/botHighlight";
import { T } from "gt-react";
import { CircleHelpIcon } from "lucide-react";

import { useQuietThreadShellSelector } from "../state/entities";
import { DismissBotQuestion } from "./BotQuestions";

type Shown = {
  /** It asks something that still waits on the person. */
  readonly asking: boolean;
  readonly text: string;
  /** The question on the server's list, which the person can dismiss. */
  readonly listed?: { readonly threadRef: ScopedThreadRef; readonly question: BotQuestion };
};

/**
 * In a bot's own conversation a question stands out for as long as it waits on the person, and the
 * "Result:" or "Question:" label a bot writes is left out. Every other thread shows text as it is.
 */
export function useBotHighlight(
  threadRef: ScopedThreadRef | null,
  text: string,
  message: { readonly id: string; readonly createdAt: string },
): Shown {
  const waits = useQuietThreadShellSelector(threadRef, (shell) =>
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
    ...(waits === true || threadRef === null ? {} : { listed: { threadRef, question: waits } }),
  };
}

export const botHighlightClass = (shown: Shown) =>
  shown.asking ? "border-l-2 border-primary pl-3.5!" : null;

export function BotHighlightLabel({ shown }: { shown: Shown }) {
  if (!shown.asking) return null;
  return (
    <div
      data-bot-highlight="question"
      className="mb-1 flex items-center gap-1.5 font-mono text-2xs uppercase tracking-wider text-primary"
    >
      <CircleHelpIcon aria-hidden className="size-3.5 stroke-2" />
      <T>Waiting on you</T>
      {shown.listed ? (
        <span className="ms-auto font-sans normal-case tracking-normal text-muted-foreground text-xs">
          <DismissBotQuestion {...shown.listed} />
        </span>
      ) : null}
    </div>
  );
}
