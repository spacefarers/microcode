import { buildThreadCustomInstructions } from "@t3tools/provider-core/server/threadCustomInstructions";

/** Codex truncates each `additionalContext` entry past 4,000 UTF-8 bytes. */
export const CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES = 4_000;
const KEY_PREFIX = "t3_code_zz_thread_instructions_";

/**
 * Split a string on Unicode codepoint boundaries so every chunk is at most `maxBytes` UTF-8 bytes.
 * Empty input produces an empty map so ordinary threads pay zero bytes in Codex context.
 */
export function chunkUtf8(
  text: string,
  maxBytes = CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
): string[] {
  if (text === "") return [];
  const chunks: string[] = [];
  let current = "";
  let currentBytes = 0;
  for (const char of text) {
    const charBytes = Buffer.byteLength(char, "utf8");
    if (currentBytes + charBytes > maxBytes && current !== "") {
      chunks.push(current);
      current = char;
      currentBytes = charBytes;
    } else {
      current += char;
      currentBytes += charBytes;
    }
  }
  if (current !== "") chunks.push(current);
  return chunks;
}

/**
 * Build Codex `additionalContext` entries for per-thread standing instructions.
 * Keys use `t3_code_zz_thread_instructions_01..NN` so they sort last and preserve earlier prompt cache.
 */
export function codexThreadInstructionsContext(
  customInstructions: string | undefined,
  updatedBy?: "user" | "agent",
): Record<string, string> {
  const rendered = buildThreadCustomInstructions(customInstructions, updatedBy);
  if (rendered === "") return {};
  const chunks = chunkUtf8(rendered, CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES);
  const out: Record<string, string> = {};
  for (const [index, chunk] of chunks.entries()) {
    out[`${KEY_PREFIX}${String(index + 1).padStart(2, "0")}`] = chunk;
  }
  return out;
}
