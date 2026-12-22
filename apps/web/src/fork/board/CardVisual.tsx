import type { BotMarkState } from "@t3tools/client-runtime/state/bot-mark";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useGT } from "gt-react";

import { cn } from "../../lib/utils";
import { partProps } from "./anchors";
import { NEEDS_PERSON } from "./needs";
import { RenderView, useLatestRender } from "./ThreadVisual";

/** How many of a bot's threads, newest first, the card looks through for a visual or a bar. */
const RECENT = 2;
const ROWS = 6;

type Tone = "working" | "needs" | "failed" | "done";
const TONE: Record<Tone, string> = {
  working: "bg-primary",
  needs: "bg-warning",
  failed: "bg-destructive",
  done: "bg-muted-foreground/40",
};

function toneOf(mark: BotMarkState | null): Tone {
  if (mark?.kind === "question") return "needs";
  if (mark?.kind !== "status") return "done";
  if (NEEDS_PERSON.has(mark.status)) return "needs";
  if (["working", "preparing", "connecting", "reconnecting"].includes(mark.status))
    return "working";
  return mark.status === "failed" ? "failed" : "done";
}

const ref = (thread: EnvironmentThreadShell | undefined) =>
  thread ? { environmentId: thread.environmentId, threadId: thread.id } : null;

/** The newest visual a bot or its recent threads rendered. */
export function useNewestRender(
  main: EnvironmentThreadShell,
  /** The bot's other threads, newest activity first. */
  others: readonly EnvironmentThreadShell[],
) {
  const own = useLatestRender(ref(main));
  const first = useLatestRender(ref(others[0]));
  const second = useLatestRender(ref(others[RECENT - 1]));
  return [own, first, second].reduce<typeof own>(
    (best, found) => (found && (!best || found.at > best.at) ? found : best),
    null,
  );
}

/**
 * Every bot's card has a visual: the newest one the bot or its recent threads rendered, else the
 * parts it wrote (`fallback`), else a timeline of its threads drawn from what the Board knows.
 */
export function CardVisual(props: {
  found: ReturnType<typeof useNewestRender>;
  main: EnvironmentThreadShell;
  others: readonly EnvironmentThreadShell[];
  markOf: (thread: EnvironmentThreadShell) => BotMarkState | null;
  activityAt: (thread: EnvironmentThreadShell) => string;
  /** The bot's own parts or answer, shown when nothing was rendered. */
  children: React.ReactNode;
  /** Whether `children` already draws the bot's parts, which replace the timeline. */
  hasParts: boolean;
  onOverflow: (pixels: number, render: string) => void;
}) {
  const newest = props.found;
  return (
    <>
      {newest ? (
        // The page brings its own 8px gutter, so its content lines up with the card's text.
        <div className="relative -mx-2" {...partProps("visual")}>
          <RenderView found={newest} onOverflow={props.onOverflow} />
        </div>
      ) : null}
      {newest || props.hasParts ? null : <ThreadTimeline {...props} />}
      {props.children}
    </>
  );
}

/** Each of the bot's threads as a bar from its start to its last activity, coloured by state. */
function ThreadTimeline(props: {
  main: EnvironmentThreadShell;
  others: readonly EnvironmentThreadShell[];
  markOf: (thread: EnvironmentThreadShell) => BotMarkState | null;
  activityAt: (thread: EnvironmentThreadShell) => string;
}) {
  const gt = useGT();
  const threads = (props.others.length > 0 ? props.others : [props.main]).slice(0, ROWS);
  const spans = threads.map((thread) => ({
    thread,
    tone: toneOf(props.markOf(thread)),
    start: Date.parse(thread.createdAt),
    end: Date.parse(props.activityAt(thread)),
  }));
  const from = Math.min(...spans.map((span) => span.start));
  const width = Math.max(...spans.map((span) => span.end)) - from || 1;
  const count = (tone: Tone) => spans.filter((span) => span.tone === tone).length;
  const summary = [
    count("working") > 0 ? gt`${{ count: count("working") }} working` : null,
    count("needs") > 0 ? gt`${{ count: count("needs") }} need you` : null,
    count("failed") > 0 ? gt`${{ count: count("failed") }} failed` : null,
    count("done") > 0 ? gt`${{ count: count("done") }} done` : null,
  ].filter(Boolean);
  return (
    <figure className="flex flex-col gap-1.5 py-1.5" {...partProps("timeline")}>
      {spans.map(({ thread, tone, start, end }) => (
        <div key={thread.id} className="flex items-center gap-2 text-xs">
          <span className="w-2/5 shrink-0 text-muted-foreground wrap-anywhere" dir="auto">
            {thread.title}
          </span>
          <div className="relative h-1.5 flex-1 rounded-full bg-muted">
            <div
              className={cn("absolute inset-y-0 rounded-full", TONE[tone])}
              style={{
                left: `${((start - from) / width) * 100}%`,
                width: `max(6px, ${((end - start) / width) * 100}%)`,
              }}
            />
          </div>
        </div>
      ))}
      <figcaption className="text-3xs text-muted-foreground">{summary.join(" · ")}</figcaption>
    </figure>
  );
}
