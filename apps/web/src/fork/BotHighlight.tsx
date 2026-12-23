import type { BotQuestion, ScopedThreadRef } from "@t3tools/contracts";
import { botHighlight, isBotConversation, openQuestionOf } from "@t3tools/shared/fork/botHighlight";
import { T } from "gt-react";
import { CircleHelpIcon } from "lucide-react";

import { useQuietThreadShellSelector } from "../state/entities";
import { DismissBotQuestion } from "./BotQuestions";

type Shown = {
  /** A reply the person reads for an answer, and whether it still waits on them. */
  readonly mark: "reply" | "asking" | null;
  readonly text: string;
  /** The question on the server's list, which the person can dismiss. */
  readonly listed?: { readonly threadRef: ScopedThreadRef; readonly question: BotQuestion };
};

/**
 * In a bot's own conversation, each turn's last reply (or one labeled "Result:" or "Question:")
 * gets a thin rule, and a question stands out for as long as it waits on the person.
 * Nothing steps back. Every other thread shows text as it is.
 */
export function useBotHighlight(
  threadRef: ScopedThreadRef | null,
  text: string,
  final: boolean,
  message: { readonly id: string; readonly createdAt: string },
): Shown {
  const waits = useQuietThreadShellSelector(threadRef, (shell) =>
    shell && isBotConversation(shell.group) ? openQuestionOf(shell, message) : undefined,
  );
  if (waits === undefined) return { mark: null, text };
  const highlight = botHighlight(text, final);
  if (highlight === null) return { mark: null, text };
  if (highlight.kind !== "question" || waits === null)
    return { mark: "reply", text: highlight.body };
  return {
    mark: "asking",
    text: highlight.body,
    ...(waits === true || threadRef === null ? {} : { listed: { threadRef, question: waits } }),
  };
}

export const botHighlightClass = (shown: Shown) =>
  shown.mark === null
    ? null
    : shown.mark === "asking"
      ? "border-l-2 border-primary pl-3.5!"
      : "border-l-2 border-border pl-3.5!";

export function BotHighlightLabel({ shown }: { shown: Shown }) {
  if (shown.mark !== "asking") return null;
  return (
    <div
      data-bot-highlight="question"
      className="mb-1 flex items-center gap-1.5 font-mono text-2xs uppercase tracking-wider text-primary"
    >
      <CircleHelpIcon aria-hidden className="size-3.5 stroke-2" />
      <T>Needs you</T>
      {shown.listed ? (
        <span className="ms-auto font-sans normal-case tracking-normal text-muted-foreground text-xs">
          <DismissBotQuestion {...shown.listed} />
        </span>
      ) : null}
    </div>
  );
}
