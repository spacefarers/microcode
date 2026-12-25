import { buildBotInstructions } from "@t3tools/provider-core/server/botInstructions";
import type { ProviderAdapterRuntimePolicy } from "@t3tools/provider-core/server/ProviderAdapter";

import { CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES } from "../provider/CodexDeveloperInstructions.ts";

const encoder = new TextEncoder();

/** A bot's instructions as context entries. Codex cuts an entry over its limit, so long ones span several. */
export function codexBotContext(bot: ProviderAdapterRuntimePolicy["bot"]) {
  const text = buildBotInstructions(bot);
  if (text === "") return undefined;
  const parts: string[] = [""];
  let bytes = 0;
  for (const character of text) {
    const size = encoder.encode(character).length;
    if (bytes + size > CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES) {
      parts.push("");
      bytes = 0;
    }
    parts[parts.length - 1] += character;
    bytes += size;
  }
  return Object.fromEntries(
    parts.map((value, index) => [
      // Codex emits entries in key order.
      `t3_code_zz_bot_${String(index + 1).padStart(2, "0")}`,
      { kind: "application" as const, value },
    ]),
  );
}

/**
 * What the teammate talks and works with. Behind Codex's tool search it now and then answers in
 * plain text instead, so it lists them directly.
 */
export const TEAMMATE_TOOLS: readonly string[] = [
  "tell_user",
  "hand_off",
  "look_up",
  "organize",
  "bot_edit",
  "close_question",
];
