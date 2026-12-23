import type {
  BotQuestion,
  OrchestrationV2ConversationMessage,
  ThreadGroup,
} from "@t3tools/contracts";
import { isBotConversation } from "@t3tools/shared/fork/botHighlight";

/** Questions as a bot reads them, under the ids it closes them by. */
export const listQuestions = (questions: ReadonlyArray<BotQuestion>) =>
  questions.map(({ at, text }) => `- ${at}: ${text}`).join("\n");

/**
 * An incoming message with what the bot still waits for, which the sender may be answering. Text
 * the server wrote itself says what to do.
 */
export function withOpenQuestions(
  text: string,
  message: Pick<OrchestrationV2ConversationMessage, "text" | "creationSource" | "scheduledTaskId">,
  group: ThreadGroup | null | undefined,
): string {
  const open = isBotConversation(group) ? (group?.questions ?? []) : [];
  if (
    open.length === 0 ||
    message.creationSource === "server" ||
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
