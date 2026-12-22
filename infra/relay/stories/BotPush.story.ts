import { describe, expect, it } from "@effect/vitest";
import type { RelayBotPushRequest } from "@t3tools/contracts/relay";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import * as RelaySchema from "../src/persistence/schema.ts";
import * as Story from "../testkit/story/Story.ts";

const decodeJson = (text: string) => JSON.parse(text) as Record<string, unknown>;
const START_SECONDS = Story.DEFAULT_START_TIME / 1_000;

const alice = Story.User.ref("user_bots");
const box = Story.Host.ref("env-bots-1");
const iphone = Story.Device.ios("ios-1", {
  bundleId: "com.example.app",
  apsEnvironment: "production",
  pushToken: "push-1",
});

const ask: RelayBotPushRequest = {
  requestId: "ask-1",
  collapseId: "question-1",
  alert: { title: "Private title", body: "Private body?" },
  wakeApp: true,
  sound: "page.caf",
  interruptionLevel: "time-sensitive",
  category: "bot_page_2",
  groupId: "bot-group",
  ttlSeconds: 600,
  data: { kind: "page", replyUrl: "https://box.example.test/reply/secret-token" },
};

const send = (state: Story.StoryState, push: RelayBotPushRequest, environmentId: string = box.id) =>
  state.http("POST", `/v1/environments/${environmentId}/bot-pushes`, {
    headers: {
      authorization: `Bearer ${state.getLinkedHost(box).environmentCredential}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(push),
  });
const push = (overrides: Partial<RelayBotPushRequest> = {}, environmentId?: string) =>
  Story.do(`push ${overrides.requestId ?? ask.requestId}`, (state) =>
    send(state, { ...ask, ...overrides }, environmentId),
  );
const accepted = Story.ok({ devices: [{ deviceId: "ios-1", ok: true, reason: null }] });
const sentToApns = (count: number) =>
  Story.expect(`${count} APNs requests`, ({ ctx }) => {
    expect(ctx.http.apnsRequests).toHaveLength(count);
  });

describe("Spec: bot pushes", () => {
  const story = Story.make({ name: "bot-push", recordSpans: true });
  const linkedPhone = [
    Story.User.link(alice, box, { managedTunnelsEnabled: false }),
    Story.User.registerDevice(alice, iphone),
    Story.ok(),
  ];

  it.effect("sends a page and a silent wake to permitted iPhones and keeps their content out", () =>
    story(
      ...linkedPhone,
      Story.User.registerDevice(
        alice,
        Story.Device.ios("ios-off", { preferences: { notificationsEnabled: false } }),
      ),
      Story.ok(),
      Story.User.registerDevice(alice, Story.Device.android("android-1")),
      Story.ok(),
      push(),
      accepted,
      Story.expect("the page carries its text, sound, buttons and data", ({ ctx }) => {
        expect(ctx.http.apnsRequests).toHaveLength(1);
        const [request] = ctx.http.apnsRequests;
        expect(request?.url).toBe("https://api.push.apple.com/3/device/push-1");
        expect(request?.headers).toMatchObject({
          "apns-topic": "com.example.app",
          "apns-push-type": "alert",
          "apns-priority": "10",
          "apns-collapse-id": "question-1",
          "apns-expiration": String(START_SECONDS + 600),
        });
        expect(decodeJson(request!.bodyText)).toEqual({
          aps: {
            alert: ask.alert,
            sound: "page.caf",
            "interruption-level": "time-sensitive",
            category: "bot_page_2",
            "thread-id": "bot-group",
            "content-available": 1,
          },
          body: ask.data,
        });
      }),
      Story.expect("attempts and spans hold no title, body or reply URL", ({ ctx }) =>
        Effect.promise(() => ctx.db.select().from(RelaySchema.relayDeliveryAttempts)).pipe(
          Effect.map((attempts) => {
            expect(attempts).toMatchObject([
              { kind: "bot_push", userId: alice.userId, deviceId: "ios-1", apnsStatus: 200 },
            ]);
            const recorded = JSON.stringify([
              attempts,
              ctx.spans.map((span) => [span.name, [...span.attributes], span.events]),
            ]);
            expect(recorded).toContain("relay.bot_pushes.send_to_device");
            expect(recorded).not.toMatch(/Private|secret-token/);
          }),
        ),
      ),

      Story.External.clearRecorded("apns"),
      push({ requestId: "wake-1", alert: null }),
      accepted,
      Story.expect("a silent push only wakes the app", ({ ctx }) => {
        const [request] = ctx.http.apnsRequests;
        expect(request?.headers).toMatchObject({
          "apns-push-type": "background",
          "apns-priority": "5",
        });
        expect(decodeJson(request!.bodyText)).toEqual({
          aps: { "content-available": 1 },
          body: ask.data,
        });
      }),

      Story.External.clearRecorded("apns"),
      push({ requestId: "long-1", alert: { title: "Long", body: "長".repeat(1_000) } }),
      accepted,
      Story.expect("long text shrinks to Apple's limit and the data stays whole", ({ ctx }) => {
        const [request] = ctx.http.apnsRequests;
        expect(request?.bodyBytes.byteLength).toBeLessThanOrEqual(4_096);
        const payload = decodeJson(request!.bodyText);
        expect(payload.body).toEqual(ask.data);
        expect(payload.aps).toMatchObject({ alert: { body: expect.stringMatching(/^長{900,}/) } });
      }),
    ),
  );

  it.effect(
    "sends each request once, sends an unanswered one again, and forgets a dead token",
    () => {
      return story(
        ...linkedPhone,
        push(),
        push(),
        accepted,
        sentToApns(1),

        Story.do("Apple never answers", (state) =>
          Effect.gen(function* () {
            const reached = yield* Deferred.make<void>();
            state.ctx.http.setApnsResponder(() =>
              Deferred.succeed(reached, undefined).pipe(Effect.andThen(Effect.never)),
            );
            const request = yield* Effect.forkChild(send(state, { ...ask, requestId: "ask-2" }));
            yield* Deferred.await(reached);
            const again = yield* send(state, { ...ask, requestId: "ask-2" });
            expect(again.body).toMatchObject({ devices: [{ ok: false }] });
            yield* TestClock.adjust("5 seconds");
            expect((yield* Fiber.join(request)).body).toMatchObject({ devices: [{ ok: false }] });
          }),
        ),
        sentToApns(2),
        Story.External.setApnsResponder(undefined),
        push({ requestId: "ask-2" }),
        accepted,
        push({ requestId: "ask-2" }),
        accepted,
        sentToApns(3),

        // The phone registers a new token while Apple is refusing the old one.
        Story.do("a dead token is refused during a re-registration", (state) =>
          Effect.sync(() => {
            state.ctx.http.setApnsResponder(() =>
              Effect.promise(async () => {
                await state.ctx.db
                  .update(RelaySchema.relayMobileDevices)
                  .set({ pushToken: "push-2" });
                return new Response('{"reason":"Unregistered"}', { status: 410 });
              }),
            );
          }),
        ),
        push({ requestId: "ask-3" }),
        Story.ok({ devices: [{ deviceId: "ios-1", ok: false, reason: "Unregistered" }] }),
        Story.External.setApnsResponder(
          () => new Response('{"reason":"Unregistered"}', { status: 410 }),
        ),
        push({ requestId: "ask-4" }),
        Story.expect("the new token was tried", ({ ctx }) => {
          expect(ctx.http.apnsRequests.at(-1)?.url).toContain("/push-2");
        }),
        push({ requestId: "ask-5" }),
        Story.ok({ devices: [] }),
      );
    },
  );

  it.effect("refuses other environments and counts its own rate limit", () =>
    story(
      ...linkedPhone,
      push({}, "env-someone-else"),
      Story.status(401),
      Story.External.setRateLimit("allowAgentActivityPublish", (key) => key !== box.id),
      Story.Host.publishActivity(box, "thread-1"),
      Story.status(429),
      push(),
      accepted,
      Story.External.setRateLimit("allowAgentActivityPublish", (key) => key === box.id),
      push({ requestId: "ask-2" }),
      Story.status(429, { code: "bot_push_rate_limited", retryAfterSeconds: 60 }),
      sentToApns(1),
    ),
  );

  it.effect("reports no phones when APNs is not configured", () =>
    Story.make({ config: { apns: null } })(...linkedPhone, push(), Story.ok({ devices: [] })),
  );

  it.effect("updates cards without alerting for a thread its server silenced", () => {
    const pad = Story.Device.ios("ios-pad", {
      pushToken: "push-pad",
      preferences: { liveActivitiesEnabled: false },
    });
    const pixel = Story.Device.android("android-1", { pushToken: "fcm-1" });
    const cardUpdates = ({ ctx }: Story.StoryState) =>
      ctx.http.apnsRequests
        .filter((request) => request.headers["apns-push-type"] === "liveactivity")
        .map((request) => decodeJson(request.bodyText).aps as Record<string, unknown>);
    const androidData = ({ ctx }: Story.StoryState) =>
      ctx.http.fcmRequests.map(
        (request) =>
          (decodeJson(request.bodyText).message as { readonly data: Record<string, string> }).data,
      );
    const drain = [Story.drainApns(), Story.drainFcm()];
    const forget = [
      Story.External.clearRecorded("apns"),
      Story.External.clearRecorded("fcm"),
      Story.advance("5 seconds"),
    ];
    return story(
      ...linkedPhone,
      Story.User.registerDevice(alice, pad),
      Story.User.registerDevice(alice, pixel),
      Story.User.registerLiveActivity(alice, iphone, "card-1"),
      Story.Host.publishActivity(box, "silenced"),
      Story.Host.publishActivity(box, "loud"),
      ...drain,
      ...forget,

      Story.Host.publishActivity(box, "silenced", { phase: "waiting_for_input", alert: false }),
      Story.ok(),
      ...drain,
      Story.expect("the cards change and nothing rings", (state) => {
        expect(state.ctx.http.apnsRequests).toHaveLength(1);
        const [update] = cardUpdates(state);
        expect(JSON.stringify(update?.["content-state"])).toContain("waiting_for_input");
        expect(update).not.toHaveProperty("alert");
        expect(androidData(state)).toHaveLength(1);
        expect(androidData(state)[0]).not.toHaveProperty("alert_id");
      }),
      ...forget,

      Story.Host.publishActivity(box, "silenced", { phase: "completed", alert: false }),
      Story.Host.publishActivity(box, "loud", {
        phase: "completed",
        threadTitle: "Loud thread",
      }),
      ...drain,
      Story.expect("another thread finishing with it rings for itself only", (state) => {
        const alerts = cardUpdates(state).flatMap((aps) => (aps.alert ? [aps.alert] : []));
        expect(alerts).toMatchObject([{ title: "Loud thread" }]);
        expect(
          androidData(state).flatMap((data) => (data.alert_title ? [data.alert_title] : [])),
        ).toEqual(["Loud thread"]);
        expect(
          state.ctx.http.apnsRequests
            .filter((request) => request.url.endsWith("/push-pad"))
            .map((request) => decodeJson(request.bodyText).aps),
        ).toMatchObject([{ alert: { title: "Loud thread" } }]);
      }),
    );
  });
});
