import type {
  BoardFeed,
  BoardFeedSample,
  BoardFeedState,
  BoardFeedUpdate,
} from "@t3tools/contracts";
import * as Stream from "effect/Stream";

/** A feed as a viewer has it: what it is, how it does, and its recent values, oldest first. */
export interface BoardFeedView {
  readonly feed: BoardFeed;
  readonly state: BoardFeedState;
  readonly samples: readonly BoardFeedSample[];
  /** Values since `start` of this history, so a reader that saw some knows which are new. */
  readonly count: number;
  /** Another number means the history began anew. */
  readonly start: number;
}

export function applyBoardFeed(
  known: BoardFeedView | null,
  update: BoardFeedUpdate,
): BoardFeedView | null {
  const feed = update.feed ?? known?.feed;
  if (feed === undefined) return null;
  const whole = update.whole || known === null;
  return {
    feed,
    state: update.state,
    samples: whole
      ? update.samples
      : update.samples.length === 0
        ? known.samples
        : [...known.samples, ...update.samples].slice(-feed.history),
    count: (whole ? 0 : known.count) + update.samples.length,
    start: whole ? (known?.start ?? 0) + 1 : known.start,
  };
}

/** Turns a feed's updates into the view they add up to. */
export const withBoardFeed = <E, R>(updates: Stream.Stream<BoardFeedUpdate, E, R>) =>
  updates.pipe(
    Stream.mapAccum(
      (): BoardFeedView | null => null,
      (known, update) => {
        const next = applyBoardFeed(known, update);
        return [next, next === null ? [] : [next]] as const;
      },
    ),
  );
