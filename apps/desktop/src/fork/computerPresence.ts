import type { DesktopComputerPresence } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import * as ElectronPowerMonitor from "../electron/ElectronPowerMonitor.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as IpcChannels from "../ipc/channels.ts";
import * as DesktopIpc from "../ipc/DesktopIpc.ts";

const SAMPLE_INTERVAL = Duration.seconds(15);
/** Two samples, less the timer jitter that would otherwise skip one. */
const HEARTBEAT_MS = 25_000;
/** Idle time comes in whole seconds, so input counts as newer only when it is this much newer. */
const IDLE_ROUNDING_MS = 2_000;
/** Only the "locked" answer is read, and that does not depend on the threshold. */
const LOCK_CHECK_IDLE_SECONDS = 60;

export interface ComputerReading {
  readonly idleSeconds: number;
  readonly locked: boolean;
  readonly suspended: boolean;
}

export interface ComputerPresenceState {
  readonly locked: boolean;
  readonly suspended: boolean;
  readonly wokeAtMs: number | null;
  readonly inputAtMs: number;
  readonly sent: {
    readonly atMs: number;
    readonly inputAtMs: number;
    readonly away: boolean;
  } | null;
}

/**
 * What a reading says about the person, and whether the server should hear it now: at once when the
 * computer locks, sleeps or comes back, else at most once per heartbeat and only after new input.
 */
export function observeComputer(
  before: ComputerPresenceState | null,
  reading: ComputerReading,
  nowMs: number,
) {
  const away = reading.locked || reading.suspended;
  const wokeAtMs = before?.suspended && !reading.suspended ? nowMs : (before?.wokeAtMs ?? null);
  // The idle counter can stop during sleep, which would date input from before it as recent.
  const claimedAtMs = nowMs - reading.idleSeconds * 1_000;
  const sent = before?.sent ?? null;
  // Only a person unlocks, whatever the idle counter says about a fingerprint.
  const unlocked = before?.locked === true && !away;
  const inputAtMs = unlocked
    ? nowMs
    : before !== null && wokeAtMs !== null && claimedAtMs <= wokeAtMs + IDLE_ROUNDING_MS
      ? before.inputAtMs
      : claimedAtMs;
  const report =
    sent === null ||
    sent.away !== away ||
    (!away && inputAtMs > sent.inputAtMs + IDLE_ROUNDING_MS && nowMs - sent.atMs >= HEARTBEAT_MS);
  return {
    state: {
      locked: reading.locked,
      suspended: reading.suspended,
      wokeAtMs,
      inputAtMs,
      sent: report ? { atMs: nowMs, inputAtMs, away } : sent,
    } satisfies ComputerPresenceState,
    presence: {
      idleSeconds: Math.max(0, Math.round((nowMs - inputAtMs) / 1_000)),
      locked: away,
    } satisfies DesktopComputerPresence,
    report,
  };
}

/** Tells the renderer when the person last used this computer, whichever app they used. */
export const installComputerPresence = Effect.fn("desktop.computerPresence.install")(function* () {
  const powerMonitor = yield* ElectronPowerMonitor.ElectronPowerMonitor;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const ipc = yield* DesktopIpc.DesktopIpc;
  const state = yield* Ref.make<ComputerPresenceState | null>(null);
  const suspended = yield* Ref.make(false);
  /** Null until the first lock event: a poll right after one can still see the old state. */
  const locked = yield* Ref.make<boolean | null>(null);
  const events = yield* Queue.unbounded<Effect.Effect<void>>();

  const on = (
    event: "lock-screen" | "unlock-screen" | "suspend" | "resume",
    change: Effect.Effect<void>,
  ) => powerMonitor.onSimpleEvent(event, () => void Queue.offerUnsafe(events, change));
  yield* on("lock-screen", Ref.set(locked, true));
  yield* on("unlock-screen", Ref.set(locked, false));
  yield* on("suspend", Ref.set(suspended, true));
  yield* on("resume", Ref.set(suspended, false));

  const read = Effect.gen(function* () {
    return {
      idleSeconds: yield* powerMonitor.getSystemIdleTime,
      locked:
        (yield* Ref.get(locked)) ??
        (yield* powerMonitor.getSystemIdleState(LOCK_CHECK_IDLE_SECONDS)) === "locked",
      suspended: yield* Ref.get(suspended),
    } satisfies ComputerReading;
  });

  yield* Effect.forever(
    Effect.gen(function* () {
      const reading = yield* read;
      const nowMs = yield* Clock.currentTimeMillis;
      const { presence, report } = yield* Ref.modify(state, (before) => {
        const observed = observeComputer(before, reading, nowMs);
        return [observed, observed.state];
      });
      if (report) yield* electronWindow.sendAll(IpcChannels.COMPUTER_PRESENCE_CHANNEL, presence);
      const event = yield* Queue.take(events).pipe(Effect.timeoutOption(SAMPLE_INTERVAL));
      if (Option.isSome(event)) yield* event.value;
    }).pipe(
      Effect.catchCause((cause) =>
        // Without a report the person counts as away, so one failure must not be the last sample.
        Effect.logWarning("Could not read when this computer was used", { cause }).pipe(
          Effect.andThen(Effect.sleep(SAMPLE_INTERVAL)),
        ),
      ),
    ),
  ).pipe(Effect.forkScoped);

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: IpcChannels.GET_COMPUTER_PRESENCE_CHANNEL,
      payload: Schema.Undefined,
      result: Schema.Struct({ idleSeconds: Schema.Number, locked: Schema.Boolean }),
      handler: Effect.fn("desktop.ipc.getComputerPresence")(function* () {
        const reading = yield* read;
        const nowMs = yield* Clock.currentTimeMillis;
        return observeComputer(yield* Ref.get(state), reading, nowMs).presence;
      }),
    }),
  );
});
