import type {
  RelayAgentActivityState,
  RelayDeliveryResult,
  RelayPublishResponse,
} from "@t3tools/contracts/relay";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

export { isExpiredAgentActivityState } from "./agentActivityPayloads.ts";
import * as AgentActivityRows from "./AgentActivityRows.ts";
import * as EnvironmentLinks from "../environments/EnvironmentLinks.ts";
import * as LiveActivities from "./LiveActivities.ts";
import * as ApnsDeliveries from "./ApnsDeliveries.ts";
import * as FcmDeliveries from "./FcmDeliveries.ts";

export type AgentActivityPublishError =
  | FcmDeliveries.FcmDeliveryError
  | AgentActivityRows.AgentActivityRowUpsertPersistenceError
  | AgentActivityPublishReplayed
  | AgentActivityRows.AgentActivityRowListPersistenceError
  | LiveActivities.LiveActivityEnvironmentTargetListPersistenceError
  | LiveActivities.LiveActivityTargetListPersistenceError
  | ApnsDeliveries.ApnsDeliveryError;

// Per environment. Normal hosts stay under ~50 publishes a minute (p99); this sheds retry storms
// before they reach Postgres. Hosts retry rejected publishes with backoff, so state still converges.
export const AGENT_ACTIVITY_PUBLISH_RATE_LIMIT = { limit: 120, periodSeconds: 60 } as const;

export class AgentActivityPublishRateLimiter extends Context.Service<
  AgentActivityPublishRateLimiter,
  { readonly allow: (environmentId: string) => Effect.Effect<boolean> }
>()("t3code-relay/agentActivity/AgentActivityPublisher/AgentActivityPublishRateLimiter") {}

export class AgentActivityPublishRateLimited extends Schema.TaggedError<AgentActivityPublishRateLimited>()(
  "AgentActivityPublishRateLimited",
  {},
) {
  override get message(): string {
    return "Too many agent activity publishes for this environment";
  }
}

/** The proof was already applied to the thread. */
export class AgentActivityPublishReplayed extends Schema.TaggedError<AgentActivityPublishReplayed>()(
  "AgentActivityPublishReplayed",
  { environmentId: Schema.String, threadId: Schema.String },
) {
  override get message(): string {
    return `Environment '${this.environmentId}' replayed a publish for thread '${this.threadId}'`;
  }
}

export class AgentActivityPublisher extends Context.Service<
  AgentActivityPublisher,
  {
    readonly publish: (input: {
      readonly environmentId: string;
      readonly environmentPublicKey: string;
      readonly threadId: string;
      readonly state: RelayAgentActivityState | null;
      readonly proofJti: string;
    }) => Effect.Effect<RelayPublishResponse, AgentActivityPublishError>;
    readonly replayForLiveActivityRegistration: (input: {
      readonly userId: string;
      readonly deviceId: string;
    }) => Effect.Effect<RelayDeliveryResult | null, AgentActivityPublishError>;
    readonly endIdleLiveActivities: Effect.Effect<
      void,
      LiveActivities.LiveActivityIdleTargetListPersistenceError
    >;
  }
>()("t3code-relay/agentActivity/AgentActivityPublisher") {}

const make = Effect.gen(function* () {
  const rows = yield* AgentActivityRows.AgentActivityRows;
  const liveActivities = yield* LiveActivities.LiveActivities;
  const apnsDeliveries = yield* ApnsDeliveries.ApnsDeliveries;
  const fcmDeliveries = yield* FcmDeliveries.FcmDeliveries;

  const publishForDeliveryUser = Effect.fnUntraced(function* (input: {
    readonly deliveryUser: EnvironmentLinks.AgentAwarenessDeliveryUserRecord;
    readonly targets: ReadonlyArray<LiveActivities.TargetRow>;
    readonly state: RelayAgentActivityState | null;
    readonly nowMs: number;
  }) {
    const { targets } = input;
    // microcode: iOS Live Activities are removed; skip computing/sending Live Activity aggregates so ordinary alert pushes still fire.
    const liveActivityAggregate = null;
    return yield* Effect.forEach(
      targets,
      Effect.fnUntraced(function* (target) {
        if (target.platform === "android") {
          return yield* fcmDeliveries.enqueue({ target, state: input.state });
        }
        return yield* apnsDeliveries.sendForTarget({
          target,
          aggregate: liveActivityAggregate,
          state: input.deliveryUser.notificationsEnabled ? input.state : null,
          nowMs: input.nowMs,
        });
      }),
      { concurrency: 4 },
    );
  });

  return AgentActivityPublisher.of({
    replayForLiveActivityRegistration: Effect.fn(
      "relay.agent_activity_publisher.replay_for_live_activity_registration",
    )(function* (input) {
      yield* Effect.annotateCurrentSpan({
        "relay.mobile.device_id": input.deviceId,
        "relay.operation": "replayForLiveActivityRegistration",
      });
      const targets = yield* liveActivities.listTargets({ userId: input.userId });
      const target = targets.find((row) => row.device_id === input.deviceId) ?? null;
      if (target === null) {
        return null;
      }
      if (target.platform === "android") {
        return yield* fcmDeliveries.enqueue({ target, state: null, replay: true });
      }
      // microcode: iOS Live Activities are removed; do not replay APNs Live Activity updates.
      return null;
    }),
    // An idle card receives no more publishes to clear its expired finished rows.
    endIdleLiveActivities: Effect.void.pipe(
      // microcode: iOS Live Activities are removed; cron no longer ends idle cards.
      Effect.withSpan("relay.agent_activity_publisher.end_idle_live_activities"),
    ),
    publish: Effect.fn("relay.agent_activity_publisher.publish")(function* (input) {
      yield* Effect.annotateCurrentSpan({
        "relay.environment_id": input.environmentId,
        "relay.thread_id": input.threadId,
        "relay.agent_activity.phase": input.state?.phase ?? "deleted",
      });
      // Retain terminal rows until cron pruning so completed threads remain visible alongside active ones.
      const applied = yield* rows.write(input);
      if (!applied) {
        return yield* new AgentActivityPublishReplayed({
          environmentId: input.environmentId,
          threadId: input.threadId,
        });
      }

      const deliveryTargets = yield* liveActivities.listDeliveryTargetsForEnvironment({
        environmentId: input.environmentId,
        environmentPublicKey: input.environmentPublicKey,
      });
      const now = yield* DateTime.now;
      const deliveriesByUser = yield* Effect.forEach(
        deliveryTargets,
        ({ deliveryUser, targets }) =>
          publishForDeliveryUser({
            deliveryUser,
            targets,
            state: input.state,
            nowMs: now.epochMilliseconds,
          }),
        { concurrency: 4 },
      );
      const deliveries = deliveriesByUser.flat();
      return {
        ok: true,
        deliveries: deliveries.filter(
          (delivery): delivery is RelayDeliveryResult => delivery !== null,
        ),
      };
    }),
  });
});

export const layer = Layer.effect(AgentActivityPublisher, make);
