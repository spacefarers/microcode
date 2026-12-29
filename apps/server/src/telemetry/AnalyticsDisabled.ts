// microcode: Microcode sends no product analytics. This replaces AnalyticsService.layer at the
// server's composition root, so every caller keeps compiling and `record` reports "not sent".
import type { ServerTelemetryStatus } from "@t3tools/contracts/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { AnalyticsService } from "./AnalyticsService.ts";

const OFF: ServerTelemetryStatus = { effectiveTier: "off", configuredTier: "off" };

export const layer = Layer.succeed(
  AnalyticsService,
  AnalyticsService.of({
    status: Effect.succeed(OFF),
    statusChanges: Stream.concat(Stream.succeed(OFF), Stream.never),
    record: Effect.fn("AnalyticsDisabled.record")(() => Effect.succeed(false)),
    recordError: Effect.fn("AnalyticsDisabled.recordError")(() => Effect.succeed(false)),
    setTier: Effect.fn("AnalyticsDisabled.setTier")(() => Effect.succeed(OFF)),
    flush: Effect.void,
    recordOwners: Effect.fn("AnalyticsDisabled.recordOwners")(() => Effect.void),
    watchOwners: Effect.fn("AnalyticsDisabled.watchOwners")(() => Effect.void),
  }),
);
