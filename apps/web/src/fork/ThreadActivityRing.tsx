import "./threadActivityRing.css";

import { cn } from "~/lib/utils";
import { observeVisibleAnimation } from "~/lib/visibleAnimation";

/**
 * A busy thread's status icon. Working orbits an arc; waiting breathes a core inside a still ring.
 * Only transform and opacity move, in steps, and only while the icon is on screen.
 */
export function ThreadActivityRing(props: {
  readonly state: "working" | "waiting";
  readonly className?: string | undefined;
}) {
  const working = props.state === "working";
  return (
    <span
      ref={observeVisibleAnimation}
      aria-hidden
      data-thread-activity={props.state}
      className={cn(
        "relative inline-flex size-4 shrink-0 items-center justify-center",
        props.className,
      )}
    >
      <svg viewBox="0 0 14 14" fill="none" className="absolute inset-0 size-full">
        <circle
          cx="7"
          cy="7"
          r="5.5"
          stroke="currentColor"
          strokeWidth="1.75"
          opacity={working ? 0.22 : 0.45}
        />
      </svg>
      {working ? (
        <svg
          viewBox="0 0 14 14"
          fill="none"
          data-thread-ring="orbit"
          className="absolute inset-0 size-full"
        >
          <path
            d="M7 1.5A5.5 5.5 0 0 1 11.76 9.75"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
        </svg>
      ) : null}
      <span
        data-thread-ring={working ? undefined : "breathe"}
        className="size-1 rounded-full bg-current"
      />
    </span>
  );
}
