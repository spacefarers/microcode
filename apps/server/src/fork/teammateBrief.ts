import type { Subject } from "@t3tools/contracts";

import type { Subjects } from "./subjects.ts";
import { describe, thingsOf } from "./teammateNote.ts";

const SILENT = "`(done)`";

/** How a thread of the teammate works. Its instructions stay as every thread's, so this comes first. */
const HOW = (name: string) => `How to work here:
- Your final message goes to the user word for word, under what they asked. ${name} does not rewrite or explain it. So write it like a colleague in a chat, not a report: the answer in the first sentence, in bold when it is worth finding again, and in all two to four sentences of plain words, or a short list when they asked for several things. Only what they need to know or decide. How you did it, files, commands, checks and side findings stay in this thread, which they can open. No preamble and no offer to do more. Write more only when they ask for it.
- Before it, call \`update_notes\` with where this stands now. The user reads that in their sidebar and on its page, and later threads start from it.
- Decide what you can yourself. When you need something only the user can give, end your turn with a message that begins with \`Question:\` and asks for all of it at once, with the choices. It stays open in front of them, and their answer comes here. Use no question tool, and end no other message with a question.
- To wait or watch, set \`wake_me\` and end the turn with just ${SILENT}, which nobody sees. Each time you look, call \`update_notes\` when something moved, with \`changed\` when it is worth their attention. Write a message only for the result, a problem or a question.`;

/** What a thread gets under the user's own words when the teammate hands it work. */
export function briefFor(input: {
  readonly subjects: Subjects;
  readonly project: Subject;
  readonly thing: Subject;
  readonly teammate: string;
  /** What the user told the teammate for good, which holds for all work. */
  readonly standing?: string | undefined;
  readonly part: string;
  readonly context?: string | undefined;
  /** The thread has worked on this thing already. */
  readonly goesOn: boolean;
  /** Questions of this thread the user's words may answer. */
  readonly asked: readonly string[];
}): string {
  const { subjects, project, thing, teammate, goesOn } = input;
  const others = thingsOf(subjects, project.id).filter(({ id }) => id !== thing.id);
  const known = thing.state !== undefined || thing.changes.length > 0 || thing.notes.length > 0;
  return [
    "<brief>",
    goesOn
      ? `The user wrote this to ${teammate}, who passes it on to you: it is about "${thing.title}", which you worked on.`
      : `The user wrote this to ${teammate}, who gives you the work. You have "${thing.title}" in the project "${project.title}".`,
    `Your part of it: ${input.part}\nIf the words above also ask for something else, another thread has that. Leave it out of your answer and your notes.`,
    ...(input.context ? [`${teammate} adds: ${input.context}`] : []),
    ...(input.asked.length === 0
      ? []
      : [
          `You were waiting for the user on this:\n${input.asked.map((text) => `- ${text}`).join("\n")}\nIf their words leave part of it open and you still need that, ask it again.`,
        ]),
    `What is known of the project "${project.title}":\n${describe(project, 4).join("\n")}`,
    ...(goesOn || !known
      ? []
      : [`What is known of "${thing.title}":\n${describe(thing).join("\n")}`]),
    ...(goesOn || others.length === 0
      ? []
      : [
          `Also tracked in the project, by other threads:\n${others
            .map(
              ({ title, state, line }) =>
                `- ${title}${(state ?? line) ? `: ${state ?? line}` : ""}`,
            )
            .join("\n")}`,
        ]),
    ...(input.standing
      ? [`The user's standing instructions, for you too:\n${input.standing}`]
      : []),
    goesOn
      ? `As before: \`update_notes\` with where it stands, then a final message of a few sentences written for the user, or just ${SILENT} while you wait for something.`
      : HOW(teammate),
    "</brief>",
  ].join("\n\n");
}
