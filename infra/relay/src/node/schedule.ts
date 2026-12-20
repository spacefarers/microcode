// In-process stand-in for Workers cron triggers. Runs fire on wall-clock boundaries, like
// `*/n * * * *`, and never overlap: a slow run delays the next boundary instead of stacking.
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

export const millisUntilNextBoundary = (nowMillis: number, everyMinutes: number) => {
  const period = everyMinutes * 60_000;
  return period - (nowMillis % period);
};

/** Forks `job` into the current scope to run every `everyMinutes` minutes. */
export const everyMinutes = Effect.fn("RelaySchedule.everyMinutes")(function* <E, R>(
  name: string,
  everyMinutes: number,
  job: Effect.Effect<void, E, R>,
) {
  const wait = Effect.flatMap(Clock.currentTimeMillis, (now) =>
    Effect.sleep(millisUntilNextBoundary(now, everyMinutes)),
  );
  const run = job.pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Scheduled relay job failed", { job: name, cause }),
    ),
  );
  yield* wait.pipe(Effect.andThen(run), Effect.forever, Effect.forkScoped);
});
