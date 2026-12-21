import type { ChatMessage } from "../../types";

// Only the local optimistic object gets an entrance, once, even if the list remounts it.
const pending = new WeakSet<ChatMessage>();

export function markMessageForEntrance(message: ChatMessage): void {
  pending.add(message);
}

export function animateSentMessage(message: ChatMessage, bubble: HTMLElement): void {
  if (!pending.delete(message)) return;
  const view = bubble.ownerDocument.defaultView;
  if (!view || view.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  // Blending light text into dark text over an inverting surface loses contrast midway.
  const fromComposer = view.document.documentElement.dataset.invertedMessage === undefined;
  bubble.animate(
    [
      {
        transform: "translateY(24px) scale(0.98)",
        opacity: 0.85,
        ...(fromComposer && {
          backgroundColor: "var(--chat-composer-surface)",
          color: "var(--contrast-foreground)",
        }),
      },
      { transform: "none", opacity: 1 },
    ],
    { duration: 220, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
  );
}
