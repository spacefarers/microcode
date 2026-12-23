import type {
  BoardFeed,
  BoardFeedSample,
  BoardFeedState,
  BoardFeedUpdate,
} from "@t3tools/contracts";
import * as Stream from "effect/Stream";

/** A feed as a viewer has it: what it is, how it does, and its recent values, oldest first. */
export interface BoardFeedView {
  /** Null when its bot has no feed of that name. */
  readonly feed: BoardFeed | null;
  readonly state: BoardFeedState;
  readonly samples: readonly BoardFeedSample[];
  /** The history `count` belongs to. Each start of one, and each subscription, has its own. */
  readonly history: object;
  /** Values so far in this history, so a reader that saw some knows which are new. */
  readonly count: number;
}

export function applyBoardFeed(
  known: BoardFeedView | null,
  update: BoardFeedUpdate,
): BoardFeedView {
  const whole = update.whole || known === null;
  const samples = whole
    ? update.samples
    : update.samples.length === 0
      ? known.samples
      : [...known.samples, ...update.samples];
  return {
    feed: update.feed === undefined ? (known?.feed ?? null) : update.feed,
    state: update.state,
    samples: samples.length > update.kept ? samples.slice(-update.kept) : samples,
    history: whole ? {} : known.history,
    count: (whole ? 0 : known.count) + update.samples.length,
  };
}

/** The values of `view` that a reader of `seen` lacks, or null when it must start over. */
export function newBoardSamples(
  seen: Pick<BoardFeedView, "history" | "count"> | undefined,
  view: BoardFeedView,
): readonly BoardFeedSample[] | null {
  const fresh = seen?.history === view.history ? view.count - seen.count : Infinity;
  return fresh > view.samples.length ? null : view.samples.slice(view.samples.length - fresh);
}

/** Turns a feed's updates into the view they add up to. */
export const withBoardFeed = <E, R>(updates: Stream.Stream<BoardFeedUpdate, E, R>) =>
  updates.pipe(
    Stream.mapAccum(
      (): BoardFeedView | null => null,
      (known, update) => {
        const next = applyBoardFeed(known, update);
        return [next, [next]] as const;
      },
    ),
  );
