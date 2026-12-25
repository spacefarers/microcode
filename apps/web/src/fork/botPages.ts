import { threadKey } from "@t3tools/client-runtime/state/entities";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { type BotPage, type EnvironmentId, type ThreadId, WS_METHODS } from "@t3tools/contracts";
import { isBotConversation } from "@t3tools/shared/fork/botHighlight";
import { botNotifyLevel } from "@t3tools/shared/fork/botPush";
import { isHiddenPrimaryBot, openBotPage } from "@t3tools/shared/fork/threadBots";
import * as Option from "effect/Option";
import { Atom, type AtomRegistry } from "effect/reactivity";
import { getMessages, msg } from "gt-react";

import { connectionAtomRuntime } from "../connection/runtime";
import { liveShellEnvironmentIdsAtom } from "../state/shell";
import { environmentThreadShells } from "../state/threads";
import { threadNotificationTag } from "../threadNotifications";
import { useThreadPopoutStore } from "../threadPopoutStore";
import { serverEnvironment } from "../state/server";
import { botNotificationSettingsAtom } from "./botAlerts";

export interface OpenBotPage {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly bot: string;
  readonly page: BotPage;
}

/**
 * The bots' urgent asks nobody answered or silenced yet, oldest first. A cached list never opens
 * one, since it may be long answered, but a dropped connection does not close one either.
 */
export const openBotPagesAtom = Atom.make((get): readonly OpenBotPage[] => {
  const previous = Option.getOrElse(get.self<readonly OpenBotPage[]>(), () => []);
  const known = new Set(previous.map(({ key }) => key));
  const live = get(liveShellEnvironmentIdsAtom);
  const pages: OpenBotPage[] = [];
  let unmutesAt = Infinity;
  for (const thread of get(environmentThreadShells.visibleThreadShellsAtom)) {
    const { environmentId, id: threadId, group } = thread;
    if (!isBotConversation(group) || !group || thread.archivedAt !== null) continue;
    if (isHiddenPrimaryBot(thread, get(serverEnvironment.hidePrimaryBotAtom(environmentId))))
      continue;
    const page = openBotPage(thread);
    if (page === null || page.seenAt !== undefined) continue;
    const key = `${threadKey({ environmentId, threadId })}:${page.at}`;
    if (!live.has(environmentId) && !known.has(key)) continue;
    const settings = get(botNotificationSettingsAtom(environmentId));
    const nowMs = Date.now();
    if (botNotifyLevel(settings, group.id, nowMs) === "nothing") {
      for (const until of [settings.mutedUntil, settings.bots[group.id]?.mutedUntil]) {
        const endsAt = until == null ? NaN : Date.parse(until);
        if (endsAt > nowMs && endsAt <= Date.parse(page.answerBy))
          unmutesAt = Math.min(unmutesAt, endsAt);
      }
      continue;
    }
    pages.push({ key, environmentId, threadId, bot: group.name, page });
  }
  if (unmutesAt !== Infinity) {
    const timer = setTimeout(() => get.refreshSelf(), unmutesAt - Date.now() + 1);
    get.addFinalizer(() => clearTimeout(timer));
  }
  pages.sort((a, b) => a.page.at.localeCompare(b.page.at));
  return pages.length === previous.length &&
    pages.every(
      (open, index) =>
        open.key === previous[index]!.key &&
        JSON.stringify(open.page) === JSON.stringify(previous[index]!.page),
    )
    ? previous
    : pages;
}).pipe(Atom.keepAlive, Atom.withLabel("web-open-bot-pages"));

export const acknowledgeBotPage = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "web:bots:acknowledge-page",
  tag: WS_METHODS.botsAcknowledgePage,
  concurrency: {
    mode: "singleFlight",
    key: ({ environmentId, input }) => `${environmentId}:${input.threadId}:${input.at}`,
  },
});

const appHasFocus = () =>
  document.hasFocus() ||
  useThreadPopoutStore.getState().popouts.some(({ window }) => window.document.hasFocus());

/**
 * Tells the system about each page once, with its sound, when the person is in another app. The
 * notification mode does not apply: each bot's own level does, and it never raises the window.
 */
export function startBotPageAlerts(registry: AtomRegistry.AtomRegistry): () => void {
  const alerted = new Set<string>();
  const shown = new Map<string, Notification>();
  const closeAll = () => {
    for (const notification of shown.values()) notification.close();
    shown.clear();
  };
  const show = async ({ key, bot, page, environmentId, threadId }: OpenBotPage) => {
    const m = await getMessages();
    if (!registry.get(openBotPagesAtom).some((open) => open.key === key)) return;
    try {
      const notification = new Notification(m(msg`${{ bot }} needs an answer now`), {
        body: `${page.question}\n${page.why}`,
        tag: `${threadNotificationTag(environmentId, threadId)}-page`,
        requireInteraction: true,
      });
      notification.addEventListener("click", () => {
        notification.close();
        window.focus();
        void window.desktopBridge?.revealWindow().catch(() => undefined);
      });
      shown.set(key, notification);
    } catch {
      // Some browsers expose Notification but reject desktop presentation.
    }
  };
  const sync = (pages: readonly OpenBotPage[]) => {
    const open = new Set(pages.map(({ key }) => key));
    for (const [key, notification] of shown) {
      if (open.has(key)) continue;
      notification.close();
      shown.delete(key);
    }
    for (const page of pages) {
      if (alerted.has(page.key)) continue;
      alerted.add(page.key);
      if (appHasFocus() || typeof Notification === "undefined") continue;
      if (Notification.permission === "granted") void show(page);
    }
  };
  const unsubscribe = registry.subscribe(openBotPagesAtom, sync, { immediate: true });
  window.addEventListener("focus", closeAll);
  return () => {
    unsubscribe();
    window.removeEventListener("focus", closeAll);
    closeAll();
  };
}
