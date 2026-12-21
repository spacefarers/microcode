// The composer clears the instant it sends, so the box is measured before the send and the
// bubble is found once its optimistic row mounts. The flight is keyed by message id so a send that
// never reaches the timeline (queued, rejected) can't animate onto some other message.

const FLIGHT_DURATION_MS = 460;
const FLIGHT_FADE_IN_MS = 160;
const FLIGHT_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

interface PendingSendFlight {
  readonly from: DOMRect;
  readonly text: string;
  readonly messageId: string | null;
}

let pending: PendingSendFlight | null = null;

export function captureSendFlight(origin: HTMLElement | null, text: string): void {
  const trimmed = text.trim();
  pending =
    origin && trimmed && !prefersReducedMotion()
      ? { from: origin.getBoundingClientRect(), text: trimmed, messageId: null }
      : null;
}

export function attachSendFlight(messageId: string): void {
  if (pending !== null && pending.messageId === null) pending = { ...pending, messageId };
}

export function takeSendFlight(messageId: string): PendingSendFlight | null {
  if (pending === null || pending.messageId !== messageId) return null;
  const flight = pending;
  pending = null;
  return flight;
}

/** Floats the captured text from the composer box into `target`, the bubble it becomes. */
export function playSendFlight(flight: PendingSendFlight, target: HTMLElement): void {
  if (typeof target.animate !== "function") return;

  const ghost = document.createElement("div");
  ghost.className =
    "pointer-events-none fixed z-50 overflow-hidden rounded-2xl bg-card p-3 text-sm text-foreground shadow-composer whitespace-pre-wrap break-words";
  ghost.textContent = flight.text;
  const { from } = flight;
  Object.assign(ghost.style, {
    left: `${from.left}px`,
    top: `${from.top}px`,
    width: `${from.width}px`,
    height: `${from.height}px`,
  });
  document.body.append(ghost);

  // Hidden from the first paint, so the bubble never shows at its rest spot before the flight lands.
  const reveal = target.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: FLIGHT_FADE_IN_MS,
    delay: FLIGHT_DURATION_MS - FLIGHT_FADE_IN_MS,
    fill: "backwards",
    easing: "ease-out",
  });

  // Measured a frame later, once the timeline has scrolled to show the new row.
  requestAnimationFrame(() => {
    const to = target.getBoundingClientRect();
    const onScreen = to.width > 0 && to.height > 0 && to.bottom > 0 && to.top < window.innerHeight;
    if (!onScreen) {
      reveal.cancel();
      ghost.remove();
      return;
    }
    const ghostStyle = getComputedStyle(ghost);
    const targetStyle = getComputedStyle(target);
    const flying = ghost.animate(
      [
        {
          left: `${from.left}px`,
          top: `${from.top}px`,
          width: `${from.width}px`,
          height: `${from.height}px`,
          backgroundColor: ghostStyle.backgroundColor,
          color: ghostStyle.color,
        },
        {
          left: `${to.left}px`,
          top: `${to.top}px`,
          width: `${to.width}px`,
          height: `${to.height}px`,
          backgroundColor: targetStyle.backgroundColor,
          color: targetStyle.color,
        },
      ],
      { duration: FLIGHT_DURATION_MS, easing: FLIGHT_EASING },
    );
    const remove = () => ghost.remove();
    flying.finished.then(remove, remove);
  });
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}
