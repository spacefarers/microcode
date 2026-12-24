import type { ThreadId } from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { isQuietText } from "@t3tools/shared/fork/botHighlight";

const CLOSING_WORD = "(done)";

/**
 * Whether an event brings only the word a bot ends its turn with, or text that may still become it.
 * It is never stored, so no app has to know to hide it, whatever its version.
 */
export function isClosingWord(
  event: ProviderAdapter.ProviderAdapterEvent,
  threadId: ThreadId,
): boolean {
  const written =
    event.type === "message.updated" && event.message.role === "assistant"
      ? event.message
      : event.type === "turn_item.updated" && event.turnItem.type === "assistant_message"
        ? event.turnItem
        : null;
  if (written?.threadId !== threadId) return false;
  if (isQuietText(written.text)) return true;
  const start = written.text
    .trimStart()
    .replace(/^[`*_]+/, "")
    .toLowerCase();
  return written.streaming && CLOSING_WORD.startsWith(start);
}
