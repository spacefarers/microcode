import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type * as Atom from "effect/reactivity/Atom";

import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import { type EnvironmentCatalogState, enabledEnvironmentIds } from "./connections.ts";
import * as EnvironmentShells from "./environmentShells.ts";
import { runStreamInEnvironment } from "./environmentStreams.ts";
import { createRuntimeCommand } from "./runtime.ts";

/** The spinner stops by then, whatever a machine that never answers is still doing. */
const REFRESH_TIMEOUT = "15 seconds";

const refreshListeners = new Set<() => void>();

/**
 * One wakeup per pull to refresh, for a platform's `ConnectionWakeups`: the thread lists subscribe
 * again and the account's machines are listed again, as when a browser tab comes back.
 */
export const threadListRefreshWakeups = Stream.callback<"application-active">((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const wake = () => Queue.offerUnsafe(queue, "application-active");
      refreshListeners.add(wake);
      return wake;
    }),
    (wake) => Effect.sync(() => refreshListeners.delete(wake)),
  ).pipe(Effect.asVoid),
);

interface RefreshTarget {
  readonly environmentId: EnvironmentId;
  /** The machine is often off, so the refresh does not wait for it while it is disconnected. */
  readonly oftenOffline: boolean;
}

/** Refreshes every target's thread list, and ends once each has synchronized or failed to connect. */
const refreshThreadLists = Effect.fn("refreshThreadLists")(function* (
  targets: ReadonlyArray<RefreshTarget>,
) {
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const shells = yield* EnvironmentShells.EnvironmentShells;

  const watch = Effect.fnUntraced(function* ({ environmentId, oftenOffline }: RefreshTarget) {
    const shellWatched = yield* Deferred.make<void>();
    const connectionWatched = yield* Deferred.make<boolean>();
    // The first element is the state from before the refresh; `live` counts only after a new sync.
    const synchronized = shells.changes(environmentId).pipe(
      Stream.tap(() => Deferred.succeed(shellWatched, undefined)),
      Stream.drop(1),
      Stream.dropWhile((shell) => shell.status === "live"),
      Stream.filter((shell) => shell.status === "live" || Option.isSome(shell.error)),
      Stream.runHead,
    );
    const failedToConnect = runStreamInEnvironment(
      environmentId,
      Stream.unwrap(
        Effect.map(EnvironmentSupervisor.EnvironmentSupervisor, (supervisor) =>
          SubscriptionRef.changes(supervisor.state),
        ),
      ),
    ).pipe(
      Stream.tap(({ phase }) => Deferred.succeed(connectionWatched, phase === "connected")),
      Stream.dropWhile(({ phase }) => phase !== "connecting"),
      Stream.filter(({ phase }) => phase !== "connecting" && phase !== "connected"),
      Stream.runHead,
      Effect.catchTags({ EnvironmentNotRegisteredError: () => Effect.void }),
      Effect.tap(() => Deferred.succeed(connectionWatched, false)),
    );
    const settled = yield* Effect.raceFirst(synchronized, failedToConnect).pipe(Effect.forkScoped);
    yield* Deferred.await(shellWatched);
    const connected = yield* Deferred.await(connectionWatched);
    return { settled, optional: oftenOffline && !connected };
  });

  yield* Effect.gen(function* () {
    const watched = yield* Effect.forEach(targets, watch, { concurrency: "unbounded" });
    // A retry also reconnects what waits for the user: an offline or a signed-out machine.
    yield* Effect.forEach(targets, ({ environmentId }) => registry.retryNow(environmentId), {
      concurrency: "unbounded",
      discard: true,
    });
    for (const wake of refreshListeners) wake();
    const required = watched.filter(({ optional }) => !optional);
    yield* Effect.forEach(required.length > 0 ? required : watched, ({ settled }) =>
      Fiber.await(settled),
    );
  }).pipe(Effect.scoped, Effect.timeoutOption(REFRESH_TIMEOUT));
});

export function createThreadListRefreshCommand<R, E>(
  runtime: Atom.AtomRuntime<
    EnvironmentRegistry.EnvironmentRegistry | EnvironmentShells.EnvironmentShells | R,
    E
  >,
  input: {
    readonly catalogValueAtom: Atom.Atom<EnvironmentCatalogState>;
    readonly serverConfigValueAtom: (
      environmentId: EnvironmentId,
    ) => Atom.Atom<ServerConfig | null>;
  },
) {
  return createRuntimeCommand(runtime, {
    label: "thread-list:refresh",
    concurrency: { mode: "singleFlight", key: () => "thread-list" },
    execute: (_input: void, registry) =>
      refreshThreadLists(
        Array.from(
          enabledEnvironmentIds(registry.get(input.catalogValueAtom)),
          (environmentId) => ({
            environmentId,
            oftenOffline:
              registry.get(input.serverConfigValueAtom(environmentId))?.environment.alwaysOn ===
              false,
          }),
        ),
      ),
  });
}
