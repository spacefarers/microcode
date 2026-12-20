// microcode: Microcode sends no product analytics. This replaces AnalyticsService.layer at the
// server's composition root, so every caller keeps compiling and `record` reports "not sent".
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { AnalyticsService } from "./AnalyticsService.ts";

export const layer = Layer.succeed(
  AnalyticsService,
  AnalyticsService.of({
    record: Effect.fn("AnalyticsDisabled.record")(() => Effect.succeed(false)),
    flush: Effect.void,
    recordOwners: Effect.fn("AnalyticsDisabled.recordOwners")(() => Effect.void),
  }),
);
