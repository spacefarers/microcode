import type { NotificationResponse } from "expo-notifications";
import * as Notifications from "expo-notifications";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { BOT_ACTION, botPushCategory } from "@t3tools/shared/fork/botPush";
import { mSource } from "gt-react-native";

import { botNotificationCategories } from "../../fork/botNotifications";
import { consumeAndroidLaunchIntent } from "../../native/androidLaunchIntent";
import { foregroundNotificationBehavior } from "./foregroundNotificationBehavior";
import { installAgentNotificationNavigation } from "./notificationNavigation";
import { consumeLastAgentNotificationResponse } from "./notificationResponseConsumer";

import {
  extractAgentNotificationDeepLink,
  routeAgentNotificationResponseOnce,
} from "./notificationPayload";

const readyQueue = vi.hoisted(() => [] as Array<() => void>);

vi.mock("expo-notifications", () => ({
  DEFAULT_ACTION_IDENTIFIER: "default",
  setNotificationHandler: vi.fn(),
  addNotificationResponseReceivedListener: vi.fn(() => ({ remove: vi.fn() })),
  getLastNotificationResponseAsync: vi.fn(),
  clearLastNotificationResponseAsync: vi.fn(),
}));
vi.mock("../../lib/rootNavigation", () => ({
  whenRootNavigationReady: (callback: () => void) => {
    readyQueue.push(callback);
  },
}));
vi.mock("../../native/androidLaunchIntent", () => ({
  consumeAndroidLaunchIntent: vi.fn(),
}));
vi.mock("../../fork/botNotificationRuntime", () => ({
  restoreUnsentReply: vi.fn(),
}));
vi.mock("./androidNotifications", () => ({ setAndroidThreadOnScreen: vi.fn() }));

function responseWithData(data: Record<string, unknown>, identifier = "notification-1") {
  return {
    notification: {
      request: {
        identifier,
        content: {
          data,
        },
      },
    },
  };
}

afterEach(() => {
  readyQueue.length = 0;
  vi.restoreAllMocks();
});

describe("extractAgentNotificationDeepLink", () => {
  it("uses explicit deep links from APNs payload data", () => {
    expect(
      extractAgentNotificationDeepLink(
        responseWithData({
          deepLink: "/threads/env/thread",
          environmentId: "ignored",
          threadId: "ignored",
        }),
      ),
    ).toBe("/threads/env/thread");
  });

  it("falls back to the thread route from environment and thread ids", () => {
    expect(
      extractAgentNotificationDeepLink(
        responseWithData({
          environmentId: "env 1",
          threadId: "thread/2",
        }),
      ),
    ).toBe("/threads/env%201/thread%2F2");
  });

  it("ignores malformed or external links", () => {
    expect(
      extractAgentNotificationDeepLink(responseWithData({ deepLink: "https://example.com" })),
    ).toBeNull();
    expect(
      extractAgentNotificationDeepLink(responseWithData({ deepLink: "/settings" })),
    ).toBeNull();
    expect(
      extractAgentNotificationDeepLink(responseWithData({ deepLink: "//example.com" })),
    ).toBeNull();
    expect(
      extractAgentNotificationDeepLink(responseWithData({ deepLink: "/threads/env/thread?x=1" })),
    ).toBeNull();
    expect(extractAgentNotificationDeepLink({})).toBeNull();
  });
});

describe("routeAgentNotificationResponseOnce", () => {
  it("retries a failed initial response and deduplicates it after navigation succeeds", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = responseWithData({ deepLink: "/threads/env/thread" }) as NotificationResponse;
    const handledResponseIds = new Set<string>();
    const navigate = vi.fn().mockImplementationOnce(() => {
      throw new Error("navigation not ready");
    });
    const clearLastResponse = vi.fn(() => Promise.resolve());
    const consume = () =>
      consumeLastAgentNotificationResponse({
        getLastResponse: () => Promise.resolve(response),
        clearLastResponse,
        handleResponse: (response) =>
          routeAgentNotificationResponseOnce({ handledResponseIds, response, navigate }),
      });

    await consume();
    expect(handledResponseIds.size).toBe(0);
    expect(clearLastResponse).not.toHaveBeenCalled();

    await consume();
    expect(navigate).toHaveBeenCalledTimes(2);
    expect(navigate).toHaveBeenLastCalledWith("/threads/env/thread");
    expect(clearLastResponse).toHaveBeenCalledOnce();

    routeAgentNotificationResponseOnce({ handledResponseIds, response, navigate });
    expect(navigate).toHaveBeenCalledTimes(2);
  });
});

describe("bot notifications", () => {
  const response = (input: { readonly action?: string; readonly date?: number }) => ({
    actionIdentifier: input.action ?? "default",
    notification: {
      date: input.date ?? 1,
      request: {
        identifier: "question-1",
        content: { data: { deepLink: "/threads/env/thread" } },
      },
    },
  });

  it("opens the thread for a tap but not for a reply, a choice or Got it", () => {
    const navigate = vi.fn();
    const route = (input: Parameters<typeof response>[0]) =>
      routeAgentNotificationResponseOnce({
        handledResponseIds: new Set(),
        response: response(input),
        navigate,
      });
    route({ action: BOT_ACTION.reply });
    route({ action: `${BOT_ACTION.choice}1` });
    route({ action: BOT_ACTION.seen });
    expect(navigate).not.toHaveBeenCalled();
    route({});
    expect(navigate).toHaveBeenCalledExactlyOnceWith("/threads/env/thread");
  });

  it("opens the thread again when a later page replaced the one tapped before", () => {
    const navigate = vi.fn();
    const handledResponseIds = new Set<string>();
    for (const date of [1, 1, 2])
      routeAgentNotificationResponseOnce({
        handledResponseIds,
        response: response({ date }),
        navigate,
      });
    expect(navigate).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["page", false, { shows: true, sounds: true }],
    ["ask", false, { shows: true, sounds: false }],
    ["ask", true, { shows: false, sounds: false }],
    // An unlocked phone left on the thread does not mean that somebody is looking.
    ["page", true, { shows: true, sounds: true }],
    ["answered", false, { shows: false, sounds: false }],
    // Typed words that did not arrive show even in front of their own thread.
    ["unsent", true, { shows: true, sounds: false }],
  ])("presents %s in the open app, with its thread on screen: %s", (kind, onScreen, expected) => {
    const notification = {
      request: {
        identifier: "question-1",
        content: { data: { kind, environmentId: "env", threadId: "thread" } },
      },
    };
    expect(
      foregroundNotificationBehavior(
        notification as never,
        onScreen ? "/threads/env/thread" : null,
      ),
    ).toMatchObject({
      shouldShowBanner: expected.shows,
      shouldShowList: expected.shows,
      shouldPlaySound: expected.sounds,
    });
  });

  it("registers a category for every push, with at most the four buttons iOS shows", () => {
    const categories = new Map(
      botNotificationCategories(mSource).map((category) => [
        category.identifier,
        category.actions.map((action) => action.identifier),
      ]),
    );
    const choice = (number: number) => `${BOT_ACTION.choice}${number}`;
    expect(categories.size).toBe(6);
    expect(categories.get(botPushCategory("ask", 0))).toEqual([BOT_ACTION.reply]);
    expect(categories.get(botPushCategory("ask", 3))).toEqual([
      choice(1),
      choice(2),
      choice(3),
      BOT_ACTION.reply,
    ]);
    expect(categories.get(botPushCategory("page", 2))).toEqual([
      choice(1),
      choice(2),
      BOT_ACTION.reply,
      BOT_ACTION.seen,
    ]);
    expect(categories.get(botPushCategory("page", 3))).toEqual([
      choice(1),
      choice(2),
      choice(3),
      BOT_ACTION.seen,
    ]);
  });
});

describe("installAgentNotificationNavigation", () => {
  const flushReady = () => {
    for (const callback of readyQueue.splice(0)) callback();
  };

  it.each([false, true])(
    "waits for root navigation readiness to consume the cold-start notification intent and keeps routing when cleanup rejects: %s",
    async (cleanupRejects) => {
      const response = responseWithData({ deepLink: "/threads/env/cold" }) as NotificationResponse;
      const getLastResponse = vi.mocked(Notifications.getLastNotificationResponseAsync);
      const clearLastResponse = vi.mocked(Notifications.clearLastNotificationResponseAsync);
      const consumeLaunchIntent = vi.mocked(consumeAndroidLaunchIntent);
      getLastResponse.mockReset().mockResolvedValue(response);
      clearLastResponse.mockReset().mockResolvedValue();
      consumeLaunchIntent.mockReset().mockImplementation(async () => {
        if (cleanupRejects) throw new Error("native bridge failed");
        return true;
      });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const navigate = vi.fn();
      const dispose = installAgentNotificationNavigation(navigate);

      try {
        await getLastResponse.mock.results[0]!.value;
        expect(navigate).toHaveBeenCalledExactlyOnceWith("/threads/env/cold");
        expect(clearLastResponse).toHaveBeenCalledOnce();
        expect(consumeLaunchIntent).not.toHaveBeenCalled();

        await clearLastResponse.mock.results[0]!.value;
        await Promise.resolve();
        expect(consumeLaunchIntent).not.toHaveBeenCalled();

        flushReady();
        expect(consumeLaunchIntent).toHaveBeenCalledExactlyOnceWith("notification");
        await consumeLaunchIntent.mock.results[0]!.value.catch(() => {});
        expect(warn).toHaveBeenCalledTimes(cleanupRejects ? 1 : 0);

        const handleResponse = vi
          .mocked(Notifications.addNotificationResponseReceivedListener)
          .mock.calls.at(-1)![0];
        handleResponse(response);
        expect(navigate).toHaveBeenCalledTimes(1);
        handleResponse(
          responseWithData(
            { deepLink: "/threads/env/warm" },
            "notification-2",
          ) as NotificationResponse,
        );
        expect(navigate).toHaveBeenCalledTimes(2);
        expect(navigate).toHaveBeenLastCalledWith("/threads/env/warm");
      } finally {
        dispose();
      }
    },
  );

  it("skips consuming the cold-start notification intent if disposed before root navigation is ready", async () => {
    const response = responseWithData({
      deepLink: "/threads/env/disposed",
    }) as NotificationResponse;
    const getLastResponse = vi.mocked(Notifications.getLastNotificationResponseAsync);
    const clearLastResponse = vi.mocked(Notifications.clearLastNotificationResponseAsync);
    const consumeLaunchIntent = vi.mocked(consumeAndroidLaunchIntent);
    getLastResponse.mockReset().mockResolvedValue(response);
    clearLastResponse.mockReset().mockResolvedValue();
    consumeLaunchIntent.mockReset().mockResolvedValue(true);

    const navigate = vi.fn();
    const disposeAfterClear = installAgentNotificationNavigation(navigate);
    await getLastResponse.mock.results[0]!.value;
    await clearLastResponse.mock.results[0]!.value;
    await Promise.resolve();
    expect(consumeLaunchIntent).not.toHaveBeenCalled();

    disposeAfterClear();
    flushReady();
    expect(consumeLaunchIntent).not.toHaveBeenCalled();

    let resolveClear!: () => void;
    getLastResponse.mockReset().mockResolvedValue(response);
    clearLastResponse.mockReset().mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveClear = resolve;
        }),
    );
    consumeLaunchIntent.mockReset().mockResolvedValue(true);

    const disposeDuringClear = installAgentNotificationNavigation(navigate);
    await getLastResponse.mock.results[0]!.value;
    disposeDuringClear();
    resolveClear();
    await clearLastResponse.mock.results[0]!.value;
    await Promise.resolve();
    expect(readyQueue).toHaveLength(0);
    flushReady();
    expect(consumeLaunchIntent).not.toHaveBeenCalled();
  });
});
