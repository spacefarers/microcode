import {
  RelayApi,
  RelayBotPushRateLimitedError,
  type RelayBotPushRequest,
  type RelayBotPushResponse,
  RelayEnvironmentPrincipal,
} from "@t3tools/contracts/relay";
import { and, eq, sql } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64Url from "effect/encoding/Base64Url";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpApiError from "effect/http-api/HttpApiError";

import * as AgentActivityPublisher from "../agentActivity/AgentActivityPublisher.ts";
import { truncateText } from "../agentActivity/agentActivityPayloads.ts";
import * as ApnsClient from "../agentActivity/ApnsClient.ts";
import {
  credentialsForTarget,
  isPermanentApnsTokenFailure,
  parsePreferences,
} from "../agentActivity/ApnsDeliveries.ts";
import * as LiveActivities from "../agentActivity/LiveActivities.ts";
import * as RelayConfiguration from "../Config.ts";
import * as RelayDb from "../db.ts";
import { currentTraceId, mapRelayCommonApiErrors } from "../http/Api.ts";
import { relayDeliveryAttempts, relayMobileDevices } from "../persistence/schema.ts";

type DeviceResult = RelayBotPushResponse["devices"][number];
type SendResult = Pick<ApnsClient.ApnsDeliveryResult, "ok" | "reason"> & {
  readonly status: number | null;
  readonly apnsId: string | null;
};

const DELIVERY_KIND = "bot_push";
// Leaves room for the database work inside the relay's 9 second request limit.
const SEND_TIMEOUT_SECONDS = 5;
// A claim this old lost its sender to a restart, so a retry may take it over.
const CLAIM_LEASE_SECONDS = SEND_TIMEOUT_SECONDS * 2;
const MAX_PAYLOAD_BYTES = 4_096;
const MIN_BODY_LENGTH = 8;

/** Apple's payload. Text shrinks to fit the size limit; the data must arrive whole. */
export function botPushPayload(push: RelayBotPushRequest): unknown {
  const { alert, data } = push;
  // Expo iOS exposes userInfo.body as notification.content.data for remote pushes.
  if (alert === null) return { aps: { "content-available": 1 }, body: data };
  const withText = (body: string) => ({
    aps: {
      alert: { title: alert.title, body },
      "interruption-level": push.interruptionLevel,
      ...(push.sound === null ? {} : { sound: push.sound }),
      ...(push.category === undefined ? {} : { category: push.category }),
      ...(push.groupId === undefined ? {} : { "thread-id": push.groupId }),
      ...(push.wakeApp ? { "content-available": 1 } : {}),
    },
    body: data,
  });
  const fits = (payload: unknown) =>
    new TextEncoder().encode(JSON.stringify(payload)).byteLength <= MAX_PAYLOAD_BYTES;
  let maxLength = alert.body.length;
  let payload = withText(alert.body);
  while (!fits(payload) && maxLength > MIN_BODY_LENGTH) {
    maxLength = Math.max(MIN_BODY_LENGTH, Math.floor(maxLength * 0.9));
    payload = withText(truncateText(alert.body, maxLength));
  }
  return payload;
}

const makeSend = Effect.gen(function* () {
  const db = yield* RelayDb.RelayDb;
  const config = yield* RelayConfiguration.RelayConfiguration;
  const apns = yield* ApnsClient.ApnsClient;
  const liveActivities = yield* LiveActivities.LiveActivities;
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;

  /** True when this call may send. False when the push was accepted or is being sent. */
  const claim = Effect.fnUntraced(function* (input: {
    readonly jobId: string;
    readonly environmentId: string;
    readonly target: LiveActivities.TargetRow;
    readonly token: string;
  }) {
    const now = yield* DateTime.now;
    const createdAt = DateTime.formatIso(now);
    const claimed = yield* db
      .insert(relayDeliveryAttempts)
      .values({
        id: yield* random.uuidV4(),
        createdAt,
        userId: input.target.user_id,
        environmentId: input.environmentId,
        deviceId: input.target.device_id,
        kind: DELIVERY_KIND,
        sourceJobId: input.jobId,
        tokenSuffix: input.token.slice(-8),
      })
      .onConflictDoUpdate({
        target: relayDeliveryAttempts.sourceJobId,
        set: { createdAt },
        setWhere: sql`${relayDeliveryAttempts.apnsStatus} is null and ${relayDeliveryAttempts.createdAt} < ${DateTime.formatIso(DateTime.subtract(now, { seconds: CLAIM_LEASE_SECONDS }))}`,
      })
      .returning({ id: relayDeliveryAttempts.id });
    return claimed.length > 0;
  });

  const storedResult = Effect.fnUntraced(function* (jobId: string) {
    const [accepted] = yield* db
      .select({ status: relayDeliveryAttempts.apnsStatus })
      .from(relayDeliveryAttempts)
      .where(eq(relayDeliveryAttempts.sourceJobId, jobId));
    return accepted?.status != null
      ? { ok: true, status: accepted.status, apnsId: null }
      : { ok: false, status: null, reason: "Already being sent.", apnsId: null };
  });

  /** Records the attempt. Only an accepted push keeps its claim, so a retry can send the rest. */
  const settle = Effect.fnUntraced(function* (jobId: string, result: SendResult) {
    yield* db
      .update(relayDeliveryAttempts)
      .set({
        ...(result.ok ? {} : { sourceJobId: null }),
        apnsStatus: result.status,
        apnsId: result.apnsId,
        ...(result.status === null
          ? { transportError: result.reason ?? null }
          : { apnsReason: result.reason ?? null }),
      })
      .where(eq(relayDeliveryAttempts.sourceJobId, jobId));
  });

  /** Leaves the row alone when the phone registered a new token during the send. */
  const forgetToken = Effect.fnUntraced(function* (
    target: LiveActivities.TargetRow,
    token: string,
  ) {
    yield* db
      .update(relayMobileDevices)
      .set({ pushToken: null, updatedAt: DateTime.formatIso(yield* DateTime.now) })
      .where(
        and(
          eq(relayMobileDevices.userId, target.user_id),
          eq(relayMobileDevices.deviceId, target.device_id),
          eq(relayMobileDevices.pushToken, token),
        ),
      );
  });

  const sendToDevice = Effect.fn("relay.bot_pushes.send_to_device")(function* (input: {
    readonly credentials: RelayConfiguration.ApnsCredentials;
    readonly environmentId: string;
    readonly push: RelayBotPushRequest;
    readonly payload: unknown;
    readonly target: LiveActivities.TargetRow;
    readonly token: string;
  }) {
    const { push, target, token } = input;
    const deviceId = target.device_id;
    yield* Effect.annotateCurrentSpan({
      "relay.mobile.device_id": deviceId,
      "relay.delivery.kind": DELIVERY_KIND,
    });
    const jobId = Base64Url.encode(
      yield* digest.digest(
        Digest.sha256,
        new TextEncoder().encode(
          [DELIVERY_KIND, input.environmentId, push.requestId, target.user_id, deviceId].join("\n"),
        ),
      ),
    );
    const now = yield* DateTime.now;
    const issuedAtUnixSeconds = Math.floor(now.epochMilliseconds / 1_000);
    const send = apns
      .sendPushNotificationRequest({
        credentials: credentialsForTarget(input.credentials, target),
        issuedAtUnixSeconds,
        request: {
          token,
          priority: push.alert === null ? "5" : "10",
          headers: {
            "apns-push-type": push.alert === null ? "background" : "alert",
            "apns-collapse-id": push.collapseId,
            "apns-expiration": String(issuedAtUnixSeconds + push.ttlSeconds),
          },
          payload: input.payload,
        },
      })
      .pipe(
        Effect.timeout(`${SEND_TIMEOUT_SECONDS} seconds`),
        Effect.catch((error) =>
          Effect.succeed({
            ok: false,
            status: null,
            reason: error._tag === "TimeoutError" ? "APNs did not answer in time." : error.message,
            apnsId: null,
          }),
        ),
      );
    const result: SendResult = yield* Effect.acquireUseRelease(
      claim({ jobId, environmentId: input.environmentId, target, token }),
      (claimed): Effect.Effect<SendResult, Effect.Error<ReturnType<typeof storedResult>>> =>
        claimed ? send : storedResult(jobId),
      (claimed, exit) =>
        claimed
          ? settle(
              jobId,
              Exit.isSuccess(exit)
                ? exit.value
                : { ok: false, status: null, reason: "Interrupted.", apnsId: null },
            ).pipe(
              Effect.catch((error) =>
                Effect.logWarning("Failed to record a bot push", { deviceId, error }),
              ),
            )
          : Effect.void,
    );
    if (result.status !== null && isPermanentApnsTokenFailure({ ...result, status: result.status }))
      yield* forgetToken(target, token);
    if (!result.ok) {
      yield* Effect.logWarning("Bot push was not accepted", {
        deviceId,
        status: result.status,
        reason: result.reason,
      });
    }
    return { deviceId, ok: result.ok, reason: result.ok ? null : (result.reason ?? null) };
  });

  return Effect.fn("relay.bot_pushes.send")(function* (input: {
    readonly environmentId: string;
    readonly environmentPublicKey: string;
    readonly push: RelayBotPushRequest;
  }) {
    const credentials = config.apns;
    if (credentials === null) return [];
    const users = yield* liveActivities.listDeliveryTargetsForEnvironment(input);
    const payload = botPushPayload(input.push);
    return yield* Effect.forEach(
      users.flatMap(({ deliveryUser, targets }) =>
        deliveryUser.notificationsEnabled
          ? targets.flatMap((target) =>
              target.platform === "ios" &&
              target.push_token !== null &&
              parsePreferences(target.preferences_json)?.notificationsEnabled
                ? [{ target, token: target.push_token }]
                : [],
            )
          : [],
      ),
      ({ target, token }) =>
        sendToDevice({ ...input, credentials, payload, target, token }).pipe(
          Effect.catch((error) =>
            Effect.logWarning("Bot push failed inside the relay", {
              deviceId: target.device_id,
              error,
            }).pipe(
              Effect.as<DeviceResult>({
                deviceId: target.device_id,
                ok: false,
                reason: "The relay could not record the push.",
              }),
            ),
          ),
        ),
      { concurrency: "unbounded" },
    );
  });
});

export const layerApi = HttpApiBuilder.group(
  RelayApi,
  "bots",
  Effect.fnUntraced(function* (handlers) {
    const send = yield* makeSend;
    const rateLimiter = yield* AgentActivityPublisher.AgentActivityPublishRateLimiter;
    return handlers.handle(
      "pushFromBot",
      Effect.fn("relay.api.bots.pushFromBot")(function* ({ params, payload }) {
        const principal = yield* RelayEnvironmentPrincipal;
        if (principal.environmentId !== params.environmentId) {
          return yield* new HttpApiError.Unauthorized({});
        }
        // Its own key, so the heartbeats of running threads cannot use up a page's allowance.
        if (!(yield* rateLimiter.allow(`bot:${params.environmentId}`))) {
          return yield* new RelayBotPushRateLimitedError({
            code: "bot_push_rate_limited",
            retryAfterSeconds:
              AgentActivityPublisher.AGENT_ACTIVITY_PUBLISH_RATE_LIMIT.periodSeconds,
            traceId: yield* currentTraceId,
          });
        }
        return {
          devices: yield* send({
            environmentId: params.environmentId,
            environmentPublicKey: principal.environmentPublicKey,
            push: payload,
          }),
        };
      }, mapRelayCommonApiErrors("not_authorized")),
    );
  }),
);
