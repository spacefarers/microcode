import type { ScopedThreadRef } from "@t3tools/contracts";
import { botHighlight, isBotConversation } from "@t3tools/shared/fork/botHighlight";
import { T } from "gt-react";
import { CircleHelpIcon } from "lucide-react";

import { useQuietThreadShellSelector } from "../state/entities";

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
  threadRef: ScopedThreadRef | null,
  text: string,
  final: boolean,
  createdAt: string,
): Shown {
  const answeredAt = useQuietThreadShellSelector(threadRef, (shell) =>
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
    </div>
  );
}
