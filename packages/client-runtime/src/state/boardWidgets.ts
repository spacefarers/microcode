import type { BoardWidget, BoardWidgetsUpdate } from "@t3tools/contracts";
import { applyBoardWidgets } from "@t3tools/shared/fork/boardWidgetUpdates";
import * as Stream from "effect/Stream";

/** Turns the server's updates into the list they add up to. */
export const withBoardWidgets = <E, R>(updates: Stream.Stream<BoardWidgetsUpdate, E, R>) =>
  updates.pipe(
    Stream.mapAccum(
      (): ReadonlyMap<string, BoardWidget> => new Map(),
      (widgets, update) => {
        const next = applyBoardWidgets(widgets, update);
        return [next, [next]] as const;
      },
    ),
  );
