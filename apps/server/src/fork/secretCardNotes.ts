import type { OrchestratorMcpRequestSecretResult } from "@t3tools/contracts";

const NOT_IN_CHAT = "Don't ask for it in chat or open another card for it.";

// The status is one every thread's tool list has always named: a new one would change that list,
// and with it every warm prompt cache. The call did end without an answer, and the note says the rest.
const unanswered = (...note: string[]) =>
  ({
    status: "timed_out",
    note: [...note, NOT_IN_CHAT].join(" "),
  }) satisfies OrchestratorMcpRequestSecretResult;

/**
 * What a bot reads when its card is in front of the user. `id` closes it with `close_question`.
 * `already` is what a card from before asks for, as another secret may go by the same label.
 */
export const cardIsOpen = (id: string, already?: string) =>
  unanswered(
    `${already === undefined ? "The card is" : `A card with this label was already open (${already}), so no other was opened. For another secret, ask with another label. It is`} open in front of the user, who also hears of it on their phone. It stays open for a day, whatever either of you says next. Only this call has ended: it does not wait for the answer.`,
    "Do what does not need the secret, then end your turn. You are woken here when the user answers, or if nobody does, so don't set `wake_me` for it.",
    `If the secret no longer matters, close the card with \`close_question\`, id ${id}.`,
  );

/** The user answered while the bot was busy, and asking again would show them the same card. */
export const cardIsAnswered = () =>
  unanswered(
    "The user already answered this card, and you have not read the answer yet. It arrives here as your next message, so end your turn.",
  );
