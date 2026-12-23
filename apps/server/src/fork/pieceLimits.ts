import { BoardPieceError } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";

const MINUTE_MS = 60_000;

/**
 * What one piece may ask of the server, over every device that shows it and its bot's own look at
 * it: so much in a minute, and the rest of what is under way waits its turn.
 */
export function pieceLimiter(limits: { readonly atOnce: number; readonly perMinute: number }) {
  const known = new Map<string, { times: number[]; readonly turns: Semaphore.Semaphore }>();
  return <A, E, R>(id: string, run: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const piece = known.get(id) ?? { times: [], turns: Semaphore.makeUnsafe(limits.atOnce) };
      known.set(id, piece);
      piece.times = piece.times.filter((at) => now - at < MINUTE_MS);
      if (piece.times.length >= limits.perMinute)
        return yield* new BoardPieceError({
          message: `This piece asked for more than ${limits.perMinute} things within a minute.`,
        });
      piece.times.push(now);
      return yield* piece.turns.withPermit(run);
    });
}
