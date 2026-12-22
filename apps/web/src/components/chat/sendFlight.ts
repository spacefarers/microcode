import { SEND_DURATION_MS, sendProgress } from "@t3tools/client-runtime/send-motion";

const pending = new WeakMap<object, { surface: HTMLElement; from: DOMRect }>();

/**
 * Remembers where a sent message's text starts. The chat composer reads its rich-text editor;
 * a plain text field (the Board's comment box) passes where its text starts.
 */
export function markMessageForEntrance(
  message: object,
  surface?: HTMLElement | null,
  textStart?: DOMRect,
): void {
  const editor = surface?.querySelector<HTMLElement>("[data-composer-rich-text]");
  const view = surface?.ownerDocument.defaultView;
  if (!surface || !view || view.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const from =
    textStart ??
    (editor?.scrollTop === 0 ? editor.firstElementChild?.getBoundingClientRect() : undefined);
  if (from?.width) pending.set(message, { surface, from });
}

export function animateSentMessage(message: object, bubble: HTMLElement): void {
  const origin = pending.get(message);
  if (!origin) return;
  pending.delete(message);
  const { surface, from } = origin;
  const doc = bubble.ownerDocument;
  const view = doc.defaultView;
  if (!view || surface.ownerDocument !== doc || !surface.isConnected) return;

  // The list can clip and reposition its rows while anchoring a new turn. Keep a
  // fixed-width copy above the composer and follow the real row until handoff.
  const target = bubble.getBoundingClientRect();
  if (!target.width || target.height > surface.clientHeight || target.width > surface.clientWidth)
    return;
  const style = view.getComputedStyle(bubble);
  const left = from.left - parseFloat(style.paddingLeft);
  const top = from.top - parseFloat(style.paddingTop);
  const width = surface.getBoundingClientRect().right - left;
  const layer = doc.createElement("div");
  layer.inert = true;
  layer.className = "pointer-events-none fixed left-0 top-0 z-50";
  const content = bubble.cloneNode(true) as HTMLElement;
  content.removeAttribute("data-user-message-bubble");
  Object.assign(content.style, {
    width: `${target.width}px`,
    maxWidth: "none",
    background: "transparent",
    boxShadow: "none",
  });
  layer.append(content);
  doc.body.append(layer);
  const color = style.backgroundColor;
  const startColor =
    doc.documentElement.dataset.invertedMessage === undefined
      ? view.getComputedStyle(surface).getPropertyValue("--chat-composer-surface") || color
      : color;
  const shadow = style.boxShadow;
  const radius = parseFloat(style.borderTopLeftRadius);
  const hide = bubble.animate([{ opacity: 0 }, { opacity: 0 }], {
    duration: SEND_DURATION_MS,
    fill: "both",
  });
  const start = view.performance.now();
  function draw(now: number) {
    const t = Math.max(0, (now - start) / SEND_DURATION_MS);
    if (t >= 1 || !bubble.isConnected || !surface.isConnected) {
      layer.remove();
      hide.cancel();
      return;
    }
    const to = bubble.getBoundingClientRect();
    const { x, y, tone } = sendProgress(t);
    layer.style.transform = `translate3d(${left + (to.left - left) * x}px, ${top + (to.top - top) * y}px, 0)`;
    layer.style.width = `${width + (target.width - width) * x}px`;
    layer.style.borderRadius = `${radius + 4 * (1 - tone)}px`;
    layer.style.backgroundColor = `color-mix(in srgb, ${startColor}, ${color} ${tone * 100}%)`;
    view?.requestAnimationFrame(draw);
  }
  draw(start);
  layer.animate([{ boxShadow: "none" }, { boxShadow: shadow }], {
    duration: SEND_DURATION_MS * 0.47,
    fill: "forwards",
  });
  view.requestAnimationFrame(() => {
    surface
      .querySelector("[data-composer-placeholder]")
      ?.animate([{ opacity: 0 }, { opacity: 0, offset: 0.38 }, { opacity: 1, offset: 0.82 }], {
        duration: SEND_DURATION_MS,
      });
  });
}
