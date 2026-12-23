import type {
  BotQuestion,
  OrchestrationV2ConversationMessage,
  ThreadGroup,
} from "@t3tools/contracts";
import { isBotConversation } from "@t3tools/shared/fork/botHighlight";

export const QUESTION_DISMISSED_PREFIX = "message:bot-question-dismissed:";

/** Questions as a bot reads them, under the ids it closes them by. */
export const listQuestions = (questions: ReadonlyArray<BotQuestion>) =>
  questions.map(({ at, text }) => `- ${at}: ${text}`).join("\n");

/** What a bot that moves to another machine must ask again there, where its list starts empty. */
export function movedQuestions(group: ThreadGroup | null | undefined): string {
  const open = isBotConversation(group) ? (group?.questions ?? []) : [];
  return open.length === 0
    ? ""
    : `\n\nThe user has not answered these questions of yours, and they did not move with you:\n${listQuestions(open)}\nIn one short message that starts with \`Question:\`, ask again whatever still waits on them.${open.some(({ card }) => card !== undefined) ? " Open a secret card again with `request_secret` instead, if the secret is still needed." : ""}`;
}

/**
 * An incoming message with what the bot still waits for, which the sender may be answering. Text
 * the server wrote itself says what to do, but a bot may have asked again what was dismissed
 * meanwhile, and only this shows it.
 */
export function withOpenQuestions(
  text: string,
  message: Pick<
    OrchestrationV2ConversationMessage,
    "id" | "text" | "attachments" | "creationSource" | "scheduledTaskId"
  >,
  group: ThreadGroup | null | undefined,
): string {
  const open = isBotConversation(group) ? (group?.questions ?? []) : [];
  if (
    open.length === 0 ||
    (message.creationSource === "server" && !message.id.startsWith(QUESTION_DISMISSED_PREFIX)) ||
    // A stopped turn that goes on has no words of its own, and must not look as if it had.
    (text === "" && message.attachments.length === 0) ||
    message.scheduledTaskId !== undefined ||
    // A command's text goes to the provider as it is.
    message.text.trimStart().startsWith("/")
  )
    return text;
  return `${text}

<open_questions>
Added by Microcode, not by the sender. You still wait on the user for:
${listQuestions(open)}
If this message answers or drops one, close it with \`close_question\`. The rest stay open and in front of the user, so leave them out of your reply.
</open_questions>`;
}
