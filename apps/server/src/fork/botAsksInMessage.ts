import type { ProviderAdapterRuntimePolicy } from "@t3tools/provider-core/server/ProviderAdapter";

/**
 * What a bot reads when it asks with its provider's question tool, or null for any other thread.
 * That tool holds the turn until the user answers, and with it every message sent to the bot.
 * Only Claude and Codex use this: a Pi dialog can come from an extension that needs its answer, and
 * the other providers do not tell a bot how to ask instead.
 */
export const botAsksInMessage = ({ bot }: Pick<ProviderAdapterRuntimePolicy, "bot">) =>
  bot === undefined
    ? null
    : `The user has not seen this. A bot does not wait here for an answer, since nobody could reach you meanwhile. Ask the same ${bot.chat ? `with \`${bot.teammate ? "tell_user" : "bot_send"}\`, \`kind: "question"\`` : "in one short `Question:` message"}, with the choices in it, and end your turn. It stays open in front of the user, and their answer arrives here as a message.`;
