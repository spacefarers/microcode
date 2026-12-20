// In-memory replacement for Workers RateLimit bindings: a fixed window per key, the same
// `{ limit, periodSeconds }` the relay declares for each limiter.
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as AgentActivityPublisher from "../agentActivity/AgentActivityPublisher.ts";
import * as HostRequests from "../environments/HostRequests.ts";
import * as HookForwarder from "../hooks/HookForwarder.ts";

export interface RateLimit {
  readonly limit: number;
  readonly periodSeconds: number;
}

export const makeFixedWindowLimiter = (rule: RateLimit) => {
  const periodMillis = rule.periodSeconds * 1_000;
  const counts = new Map<string, { window: number; count: number }>();
  let sweptWindow = 0;
  return (key: string): Effect.Effect<boolean> =>
    Effect.map(Clock.currentTimeMillis, (now) => {
      const window = Math.floor(now / periodMillis);
      if (window !== sweptWindow) {
        for (const [entryKey, entry] of counts)
          if (entry.window !== window) counts.delete(entryKey);
        sweptWindow = window;
      }
      const entry = counts.get(key);
      if (entry === undefined || entry.window !== window) {
        counts.set(key, { window, count: 1 });
        return rule.limit >= 1;
      }
      entry.count += 1;
      return entry.count <= rule.limit;
    });
};

/** Every limiter the relay HTTP app needs (mobile telemetry is not forwarded, so it has none). */
export const layer = Layer.mergeAll(
  Layer.succeed(HookForwarder.HookRateLimiter, {
    allowHook: makeFixedWindowLimiter(HookForwarder.RELAY_HOOK_RATE_LIMIT),
    allowEndpoint: makeFixedWindowLimiter(HookForwarder.RELAY_HOOK_ENDPOINT_RATE_LIMIT),
  }),
  Layer.succeed(HostRequests.HostRequestRateLimiter, {
    allowCreate: makeFixedWindowLimiter(HostRequests.HOST_REQUEST_CREATE_RATE_LIMIT),
  }),
  Layer.succeed(AgentActivityPublisher.AgentActivityPublishRateLimiter, {
    allow: makeFixedWindowLimiter(AgentActivityPublisher.AGENT_ACTIVITY_PUBLISH_RATE_LIMIT),
  }),
);
