import type { BoardPiece, BoardPiecesUpdate } from "@t3tools/contracts";
import { applyBoardPieces } from "@t3tools/shared/fork/boardPieceUpdates";
import * as Stream from "effect/Stream";

/** Turns the server's updates into the list they add up to. */
export const withBoardPieces = <E, R>(updates: Stream.Stream<BoardPiecesUpdate, E, R>) =>
  updates.pipe(
    Stream.mapAccum(
      (): ReadonlyMap<string, BoardPiece> => new Map(),
      (pieces, update) => {
        const next = applyBoardPieces(pieces, update);
        return [next, [next]] as const;
      },
    ),
  );
