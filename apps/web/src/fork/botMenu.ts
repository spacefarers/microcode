import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type EnvironmentThreadShell,
  threadRuntimeCanArchive,
} from "@t3tools/client-runtime/state/models";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type ContextMenuItem,
  type ContextMenuSource,
} from "@t3tools/contracts";
import {
  asPlainGroup,
  botMenu,
  type BotMenuAction,
  isBoardBot,
  type ListedBot,
} from "@t3tools/shared/fork/threadBots";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { useNavigate } from "@tanstack/react-router";
import { msg, part, plural, useMessages } from "gt-react";

import { openThreadGroupDialog, useSetThreadGroups } from "../components/ThreadGroupDialog";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { resolveThreadLastVisitedAt } from "../components/Sidebar.logic";
import { useMarkThreadVisited, useThreadActions } from "../hooks/useThreadActions";
import { readLocalApi } from "../localApi";
import { readThreadShells } from "../state/entities";
import { readEnvironmentScope } from "../state/session";
import { useUiStateStore } from "../uiStateStore";
import { openBotInstructions } from "./BotInstructionsDialog";
import { botCardKey } from "./board/boardBot";

type Thread = EnvironmentThreadShell;
type Bot = ListedBot<Thread>;
/** The web menu adds the Board, which mobile does not have. */
type Action = BotMenuAction | "locate";

const refOf = (thread: Thread) => scopeThreadRef(thread.environmentId, thread.id);

/** Every thread under the bot, including ones a filter or the archive hides. */
const membersOf = (bot: Bot) =>
  readThreadShells().filter((thread) => thread.group?.id === bot.group.id);

/** Threads the bot started that are done, so archiving them stops nothing. */
const finishedOf = (bot: Bot) =>
  bot.others.filter((thread) => threadRuntimeCanArchive(thread.runtime));

/** Whether the person read the bot's last reply, or null while it has none to read. */
function replyRead(main: Thread): boolean | null {
  const completedAt = main.latestRun?.completedAt;
  if (!completedAt) return null;
  const local = useUiStateStore.getState().threadLastVisitedAtById[scopedThreadKey(refOf(main))];
  const lastVisitedAt = resolveThreadLastVisitedAt(main.lastVisitedAt, local);
  return !hasUnseenCompletion({ ...main, lastVisitedAt });
}

/** The bot's own right-click menu: what a person does with the bot, not with one thread. */
export function useBotMenu() {
  const m = useMessages();
  const {
    settleThread,
    unsettleThread,
    pinThread,
    confirmAndUnpinThread,
    deleteThread,
    markThreadUnread,
  } = useThreadActions();
  const markThreadVisited = useMarkThreadVisited();
  const setThreadGroups = useSetThreadGroups();
  const navigate = useNavigate();

  const fail = async (title: string, run: () => Promise<AtomCommandResult<unknown, unknown>>) => {
    const result = await run();
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title,
          description:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ?? m(msg("An error occurred.")),
        }),
      );
    }
  };

  const items = (bot: Bot, onBoard: boolean): ContextMenuItem<Action>[] => {
    const finished = finishedOf(bot).length;
    const canOperate = readEnvironmentScope(bot.main.environmentId, AuthOrchestrationOperateScope);
    const item = (id: Action): Omit<ContextMenuItem<Action>, "id"> => {
      switch (id) {
        case "locate":
          return { label: m(msg("Locate on canvas")), icon: "text-search" };
        case "rename":
          return { label: m(msg("Rename…")), icon: "pencil" };
        case "instructions":
          return { label: m(msg("Bot instructions")), icon: "bot" };
        case "pin":
          return { label: m(msg("Pin to top")), icon: "pin" };
        case "unpin":
          return { label: m(msg("Unpin")), icon: "pin-off" };
        case "mark-read":
          return { label: m(msg("Mark read")), icon: "circle-check" };
        case "mark-unread":
          return { label: m(msg("Mark unread")), icon: "mail-open" };
        case "archive-finished":
          return {
            label: m(
              msg`Archive ${plural(
                { count: finished },
                {
                  one: part`finished thread`,
                  other: part`${{ count: finished }} finished threads`,
                },
              )}`,
            ),
            icon: "circle-check",
          };
        case "archive":
          return { label: m(msg("Archive bot")), icon: "archive" };
        case "unarchive":
          return { label: m(msg("Unarchive bot")), icon: "archive" };
        case "to-group":
          return { label: m(msg("Make a regular group")), icon: "list-tree" };
        case "delete":
          return { label: m(msg("Delete bot…")), icon: "trash", destructive: true };
      }
    };
    // Every bot but the Board bot has a card while it is not archived.
    const locate: Action[] = onBoard || bot.archived || isBoardBot(bot.group) ? [] : ["locate"];
    const [first = [], ...rest] = botMenu(bot, finished, replyRead(bot.main));
    return [[...locate, ...first], ...rest].flatMap((section, index) =>
      section.map((id, at) => ({
        id,
        ...item(id),
        ...(index > 0 && at === 0 ? { separatorBefore: true } : {}),
        // Read markers are the person's own, so read-only clients keep them.
        ...(canOperate || id === "mark-read" || id === "mark-unread" || id === "locate"
          ? {}
          : { disabled: true }),
      })),
    );
  };

  const run = async (bot: Bot, action: Action) => {
    const main = refOf(bot.main);
    switch (action) {
      case "locate":
        void navigate({ to: "/board", search: { locate: botCardKey(bot) } });
        return;
      case "rename":
        openThreadGroupDialog({ kind: "rename", group: bot.group, threads: membersOf(bot) });
        return;
      case "instructions":
        openBotInstructions(bot.main);
        return;
      case "pin":
        return fail(m(msg("Failed to pin bot")), () => pinThread(main));
      case "unpin":
        return fail(m(msg("Failed to unpin bot")), () => confirmAndUnpinThread(main));
      case "mark-read":
        markThreadVisited(main, new Date().toISOString());
        return;
      case "mark-unread":
        markThreadUnread(main);
        return;
      case "archive-finished":
        for (const thread of finishedOf(bot))
          await fail(m(msg("Failed to archive thread")), () => settleThread(refOf(thread)));
        return;
      case "archive":
        return fail(m(msg("Failed to archive bot")), () => settleThread(main));
      case "unarchive":
        return fail(m(msg("Failed to unarchive bot")), () => unsettleThread(main));
      case "to-group":
        void setThreadGroups(
          membersOf(bot).flatMap((thread) =>
            thread.group ? [{ thread, group: asPlainGroup(thread.group) }] : [],
          ),
        );
        return;
      case "delete": {
        const api = readLocalApi();
        const members = membersOf(bot);
        const confirmed =
          api &&
          (await settlePromise(() =>
            api.dialogs.confirm(
              [
                m(msg`Delete bot "${{ name: bot.group.name }}"?`),
                m(
                  msg`This permanently deletes ${plural(
                    { count: members.length },
                    {
                      one: part`its thread`,
                      other: part`its ${{ count: members.length }} threads`,
                    },
                  )} and their conversation history.`,
                ),
              ].join("\n"),
              { variant: "destructive" },
            ),
          ));
        if (!confirmed || confirmed._tag === "Failure" || !confirmed.value) return;
        for (const thread of members)
          await fail(m(msg("Failed to delete thread")), () => deleteThread(refOf(thread)));
        return;
      }
    }
  };

  /** `onBoard`: opened from the bot's own card, where locating it is moot. */
  return (
    bot: Bot,
    position: { x: number; y: number },
    source?: ContextMenuSource,
    onBoard = false,
  ) => {
    void (async () => {
      const api = readLocalApi();
      if (!api) return;
      const clicked = await settlePromise(() =>
        api.contextMenu.show(items(bot, onBoard), position, source),
      );
      if (clicked._tag === "Failure" || clicked.value === null) return;
      await run(bot, clicked.value);
    })();
  };
}
