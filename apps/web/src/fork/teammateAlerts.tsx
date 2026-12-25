import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { BotNotifyLevel, EnvironmentId, TeammateNews, ThreadId } from "@t3tools/contracts";
import { botNotifyLevel } from "@t3tools/shared/fork/botPush";
import { isTeammate } from "@t3tools/shared/fork/teammate";
import { openBotPage } from "@t3tools/shared/fork/threadBots";
import type { AnyRouter } from "@tanstack/react-router";
import { Atom, type AtomRegistry } from "effect/reactivity";
import { getMessages, msg } from "gt-react";
import { CircleCheckIcon, MessageCircleQuestionIcon } from "lucide-react";

import { toastManager } from "../components/ui/toast";
import { getClientSettings } from "../hooks/useSettings";
import { environmentQueryDataAtom } from "../state/query";
import { liveShellEnvironmentIdsAtom } from "../state/shell";
import { environmentThreadShells } from "../state/threads";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  playNotificationSound,
  setNotificationBadge,
  threadNotificationTag,
} from "../threadNotifications";
import { botNotificationSettingsAtom } from "./botAlerts";
import { supportsTeammate } from "./teammateMode";
import { projectsLive } from "./teammateState";

/** The teammate's own answer within this time of the ask is a reply the person still waits for. */
const QUICK_REPLY_MS = 20_000;
/** Lets an answer that just came reach the screen before it is looked for there. */
const PAINT_MS = 700;

type AlertPlan = "none" | "in-app" | "system";

/**
 * How news of the teammate reaches the person. A question always does, and so does an answer to
 * what they asked, unless it is a quick reply or they are looking at it.
 */
function planAlert(input: {
  readonly news: Pick<TeammateNews, "kind" | "own" | "at" | "askedAt">;
  readonly level: BotNotifyLevel;
  /** An urgent ask is open, which alerts by itself. */
  readonly paged: boolean;
  readonly focused: boolean;
  readonly onScreen: boolean;
}): AlertPlan {
  const { news } = input;
  if (input.level === "nothing") return "none";
  if (input.focused && input.onScreen) return "none";
  if (news.kind === "question") {
    if (input.paged) return "none";
  } else {
    // Nobody asked for it, so its row in the sidebar is enough.
    if (news.askedAt === undefined) return "none";
    if (news.own && Date.parse(news.at) - Date.parse(news.askedAt) < QUICK_REPLY_MS) return "none";
  }
  return input.focused ? "in-app" : "system";
}

function isOnScreen(messageId: string): boolean {
  const row = document.querySelector(`[data-timeline-row-id="${CSS.escape(messageId)}"]`);
  if (row === null) return false;
  const { top, bottom, height } = row.getBoundingClientRect();
  return height > 0 && bottom > 0 && top < window.innerHeight;
}

type Shown = {
  readonly notification?: Notification;
  readonly toast?: ReturnType<typeof toastManager.add>;
};

/**
 * Tells the person of the teammate's questions and answers, once each, and takes it back when they
 * read or answer it, here or anywhere else. The threads it started say nothing by themselves.
 */
export function startTeammateAlerts(
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
): () => void {
  const watched = new Map<string, () => void>();
  /** News this window knows of, so a reconnect tells only what is new since. */
  const known = new Map<string, Set<string>>();
  const shown = new Map<string, Shown>();
  const badge = () =>
    setNotificationBadge(
      [...shown.values()].filter(({ notification }) => notification !== undefined).length,
      "teammate",
    );
  const takeBack = (id: string) => {
    const one = shown.get(id);
    if (one === undefined) return;
    one.notification?.close();
    if (one.toast !== undefined) toastManager.close(one.toast);
    shown.delete(id);
    badge();
  };

  const open = (environmentId: EnvironmentId, threadId: ThreadId, news: TeammateNews) =>
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId, threadId },
      search: { ...(news.about === undefined ? {} : { subject: news.about }), at: news.id },
    });

  const system = (title: string, body: string, tag: string, onClick: () => void) => {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    try {
      const notification = new Notification(title, { body, tag, silent: true });
      notification.addEventListener("click", () => {
        notification.close();
        window.focus();
        void window.desktopBridge?.revealWindow().catch(() => undefined);
        onClick();
      });
      return notification;
    } catch {
      // Some browsers expose Notification but reject desktop presentation.
      return undefined;
    }
  };

  const tell = async (environmentId: EnvironmentId, threadId: ThreadId, news: TeammateNews) => {
    const m = await getMessages();
    await new Promise((resolve) => setTimeout(resolve, PAINT_MS));
    const key = threadKey({ environmentId, threadId });
    const id = key + ":" + news.id;
    // Read or answered meanwhile.
    if (!known.get(key)?.has(news.id)) return;
    const thread = registry
      .get(environmentThreadShells.visibleThreadShellsAtom)
      .find((one) => one.environmentId === environmentId && one.id === threadId);
    if (thread?.group == null) return;
    const page = openBotPage(thread);
    const { notificationMode: mode, inAppNotificationsEnabled } = getClientSettings();
    const plan = planAlert({
      news,
      level: botNotifyLevel(
        registry.get(botNotificationSettingsAtom(environmentId)),
        thread.group.id,
        Date.now(),
      ),
      paged: page !== null && page.seenAt === undefined,
      focused: document.visibilityState === "visible" && document.hasFocus(),
      onScreen: isOnScreen(news.id),
    });
    if (plan === "none") return;
    if (hasNotificationSound(mode))
      void playNotificationSound(news.kind === "question" ? "input" : "completion", () =>
        hasNotificationSound(getClientSettings().notificationMode),
      );
    const title =
      news.kind === "question"
        ? m(msg`${{ bot: thread.group.name }} asks: ${{ subject: news.title }}`)
        : m(msg`${{ bot: thread.group.name }}: ${{ subject: news.title }}`);
    if (plan === "in-app") {
      if (!inAppNotificationsEnabled) return;
      const toast: ReturnType<typeof toastManager.add> = toastManager.add({
        onRemove: () => shown.delete(id),
        type: news.kind === "question" ? "warning" : "success",
        title,
        description: news.text,
        data: {
          hideCopyButton: true,
          leadingIcon:
            news.kind === "question" ? (
              <MessageCircleQuestionIcon aria-hidden className="size-4 text-info-foreground" />
            ) : (
              <CircleCheckIcon aria-hidden className="size-4 text-success-foreground" />
            ),
        },
        actionProps: {
          children: m(msg({ context: "verb, button" })`Open`),
          onClick: () => {
            takeBack(id);
            open(environmentId, threadId, news);
          },
        },
      });
      shown.set(id, { toast });
      return;
    }
    if (!hasDesktopNotifications(mode)) return;
    const notification = system(
      title,
      news.text,
      // One for each message, so a second one never replaces the first unread.
      `${threadNotificationTag(environmentId, threadId)}-${news.id}`,
      () => open(environmentId, threadId, news),
    );
    if (notification === undefined) return;
    shown.set(id, { notification });
    badge();
  };

  // Notifications belong to the conversation and stay subscribed across view changes.
  const supported = Atom.make(
    (get) =>
      new Set([...get(liveShellEnvironmentIdsAtom)].filter((id) => get(supportsTeammate(id)))),
  );
  const sync = () => {
    const live = registry.get(supported);
    const found = new Set<string>();
    for (const { environmentId, id: threadId, group, archivedAt } of registry.get(
      environmentThreadShells.visibleThreadShellsAtom,
    )) {
      if (!isTeammate(group) || archivedAt !== null || !live.has(environmentId)) continue;
      const key = threadKey({ environmentId, threadId });
      found.add(key);
      if (watched.has(key)) continue;

      watched.set(
        key,
        registry.subscribe(
          environmentQueryDataAtom(projectsLive({ environmentId, input: { threadId } })),
          (projects) => {
            if (projects === null) return;
            const before = known.get(key);
            const now = new Set<string>(projects.news.map(({ id }) => id));
            known.set(key, now);
            for (const id of before ?? []) if (!now.has(id)) takeBack(key + ":" + id);
            // What waited already when the app opened shows in the sidebar.
            if (before === undefined) return;
            for (const news of projects.news)
              if (!before.has(news.id)) void tell(environmentId, threadId, news);
          },
          { immediate: true },
        ),
      );
    }
    for (const [key, stop] of watched) {
      if (found.has(key)) continue;
      stop();
      watched.delete(key);
    }
  };
  const stops = [
    registry.subscribe(environmentThreadShells.visibleThreadShellsAtom, sync),
    registry.subscribe(supported, sync),
  ];
  sync();
  return () => {
    for (const stop of [...stops, ...watched.values()]) stop();
    for (const id of shown.keys()) takeBack(id);
  };
}
