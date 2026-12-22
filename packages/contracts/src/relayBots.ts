import * as Schema from "effect/Schema";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";

import { EnvironmentId, PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

// microcode: pushes a bot sends the person, decided by the environment and only delivered here.

/** Holds a page with every field full. The relay shortens what Apple has no room for. */
export const RELAY_BOT_PUSH_BODY_MAX = 2_000;

const Id = TrimmedNonEmptyString.check(Schema.isMaxLength(64), Schema.isPattern(/^[\x21-\x7e]+$/));

export const RelayBotPushRequest = Schema.Struct({
  /** One per send. A retry of the same send reuses it, so the phone never sounds twice for it. */
  requestId: Id,
  /** A later push with the same id replaces this one on the phone. */
  collapseId: Id,
  /** Null sends a silent push that only wakes the app. */
  alert: Schema.NullOr(
    Schema.Struct({
      title: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
      body: TrimmedNonEmptyString.check(Schema.isMaxLength(RELAY_BOT_PUSH_BODY_MAX)),
    }),
  ),
  /** Lets the app run when the push arrives, to clear an answered question. */
  wakeApp: Schema.Boolean,
  sound: Schema.NullOr(Id),
  interruptionLevel: Schema.Literals(["passive", "active", "time-sensitive"]),
  category: Schema.optional(Id),
  /** Notifications of one group stack together. */
  groupId: Schema.optional(Id),
  /** Apple stops trying to deliver it after this. */
  ttlSeconds: PositiveInt,
  data: Schema.Record(Schema.String, Schema.String.check(Schema.isMaxLength(512))),
});
export type RelayBotPushRequest = typeof RelayBotPushRequest.Type;

export const RelayBotPushResponse = Schema.Struct({
  /** Empty when no phone can get pushes. */
  devices: Schema.Array(
    Schema.Struct({
      deviceId: TrimmedNonEmptyString,
      /** Accepted by Apple, which does not mean the person saw it. */
      ok: Schema.Boolean,
      reason: Schema.NullOr(Schema.String),
    }),
  ),
});
export type RelayBotPushResponse = typeof RelayBotPushResponse.Type;

export class RelayBotPushRateLimitedError extends Schema.TaggedError<RelayBotPushRateLimitedError>()(
  "RelayBotPushRateLimitedError",
  {
    code: Schema.Literal("bot_push_rate_limited"),
    retryAfterSeconds: PositiveInt,
    traceId: TrimmedNonEmptyString,
  },
  { httpApiStatus: 429 },
) {
  override get message(): string {
    return "Too many bot pushes for this environment";
  }
}

/** Needs the environment credential; `relay.ts` adds the middleware, which it owns. */
export const RelayBotsGroup = HttpApiGroup.make("bots").add(
  HttpApiEndpoint.post("pushFromBot", "/v1/environments/:environmentId/bot-pushes", {
    params: Schema.Struct({ environmentId: EnvironmentId }),
    payload: RelayBotPushRequest,
    success: RelayBotPushResponse,
    error: RelayBotPushRateLimitedError,
  }).annotate(OpenApi.Summary, "Send a bot's notification to the owner's phones"),
);
