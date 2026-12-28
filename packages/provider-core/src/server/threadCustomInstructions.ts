/** microcode: formats per-thread standing custom instructions injected into the prompt. */
const THREAD_INSTRUCTIONS_OPEN = "<thread_instructions>";
const THREAD_INSTRUCTIONS_CLOSE = "</thread_instructions>";

/** Escape closing tag inside user/agent text so the block cannot be prematurely terminated. */
const escapeClosingTag = (text: string): string =>
  text.replaceAll(/<(?=\/?thread_instructions>)/gi, "‹");

export function buildThreadCustomInstructions(
  customInstructions: string | undefined,
  updatedBy?: "user" | "agent",
): string {
  const trimmed = customInstructions?.trim() ?? "";
  if (trimmed === "") return "";
  const originNote =
    updatedBy === "agent"
      ? "These instructions include notes last updated by you (the agent), not immutable user orders."
      : "These instructions are standing guidance for this thread.";
  return [
    THREAD_INSTRUCTIONS_OPEN,
    `${originNote} You can update ONLY this thread's own instructions via \`t3_thread_update\` with \`action: "set_instructions"\` and \`expectedInstructions\` (or \`expectedVersion\`) when durable preferences, responsibilities, key paths, or recurring rules change. Avoid rewriting them every turn unless something durable changed.`,
    "",
    escapeClosingTag(trimmed),
    THREAD_INSTRUCTIONS_CLOSE,
  ].join("\n");
}
