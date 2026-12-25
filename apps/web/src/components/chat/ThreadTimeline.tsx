import type { ScopedThreadRef } from "@t3tools/contracts";
import { type ComponentProps, useLayoutEffect } from "react";
import { useIncrementalTimelineEntries } from "../../hooks/useIncrementalTimelineEntries";
import type { TimelineEntriesInput, TimelineEntry } from "../../session-logic";
import { useTimelineVisibleTurnItems } from "../../state/entities";
import {
  peekRememberedThreadTimeline,
  rememberReadyThreadTimeline,
  resolveThreadSwitchTimeline,
  timelineHasEphemeralPreviewUrls,
} from "../ChatView.logic";
import { BotChatProvider, botChatViewKey, useBotChatRows } from "../../fork/BotChat"; // microcode
import { TeammateListHeader, TeammateProvider } from "../../fork/Teammate"; // microcode
import { useMarkSeen, useTeammateTimeline } from "../../fork/teammateState"; // microcode
import { MessagesTimeline } from "./MessagesTimeline";

/**
 * The timeline with the streamed text. ChatView reads the thread through its quiet
 * atoms, which hold through text deltas; this reads the live turn items, so a
 * reasoning delta re-renders the timeline without re-rendering ChatView. Streamed
 * assistant text reaches only its own row, through useAssistantMessageText.
 */
export function ThreadTimeline({
  threadDetailRef,
  entriesInput,
  draftEntries,
  activeThreadKey: threadKey, // microcode
  syncing,
  detailLoading,
  ...timelineProps
}: Omit<ComponentProps<typeof MessagesTimeline>, "timelineEntries"> & {
  /** Null until the thread's detail may load; see resolveThreadDetailRef. */
  threadDetailRef: ScopedThreadRef | null;
  entriesInput: Omit<TimelineEntriesInput, "visibleTurnItems">;
  /** A local draft's optimistic rows; null for a server thread. */
  draftEntries: ReadonlyArray<TimelineEntry> | null;
  activeThreadKey: string | null;
  syncing: boolean;
  detailLoading: boolean;
}) {
  // microcode: a bot's conversation shows what was said
  const allTurnItems = useTimelineVisibleTurnItems(threadDetailRef);
  const { rows, chat } = useBotChatRows(
    threadDetailRef,
    allTurnItems,
    entriesInput.optimisticMessages,
  );
  const teammate = useTeammateTimeline(
    threadDetailRef,
    allTurnItems,
    entriesInput.optimisticMessages,
  );
  useMarkSeen(teammate, timelineProps.liveFollowEnabled !== false, threadDetailRef, rows);
  const visibleTurnItems = teammate?.rows ?? rows;
  const activeThreadKey = teammate?.viewKey ?? botChatViewKey(threadKey, chat);
  const remembered = peekRememberedThreadTimeline<ReadonlyArray<TimelineEntry>>(activeThreadKey);
  const serverEntries = useIncrementalTimelineEntries(
    activeThreadKey,
    {
      ...entriesInput,
      ...(teammate === null ? {} : { optimisticMessages: teammate.sending }), // microcode
      visibleTurnItems,
    },
    remembered,
  );
  const entries = draftEntries ?? serverEntries;
  const displayedEntries = resolveThreadSwitchTimeline({
    loading: entries.length === 0 && syncing,
    activeThreadKey,
    nextEntries: entries,
    rememberedForActive: remembered,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stores the committed ready timeline in the module-level cache used during thread switches
  useLayoutEffect(() => {
    if (detailLoading || entries.length === 0 || timelineHasEphemeralPreviewUrls(entries)) {
      return;
    }
    rememberReadyThreadTimeline({ threadKey: activeThreadKey, entries });
  }, [activeThreadKey, detailLoading, entries]);
  return (
    // microcode: the teammate's own lines say what goes on
    <BotChatProvider chat={chat && teammate ? { ...chat, work: new Map() } : chat}>
      <TeammateProvider timeline={teammate} answer={timelineProps.onSendAppMessage}>
        <MessagesTimeline
          {...timelineProps}
          // microcode: no working line but a mark, and a list position of its own
          {...(chat === null
            ? {}
            : {
                isWorking: false,
                conversation: true,
                // Rewinding counts turns, and some have no message here.
                supportsConversationRollback: false,
                displayThreadKey: activeThreadKey ?? timelineProps.routeThreadKey,
                ...(teammate === null
                  ? {}
                  : {
                      hideEmptyPlaceholder: true,
                      // It loads by ask, however far back an answer's ask goes.
                      historyControls: undefined,
                      header: <TeammateListHeader timeline={teammate} />,
                    }),
              })}
          syncing={syncing}
          timelineEntries={displayedEntries}
        />
      </TeammateProvider>
    </BotChatProvider>
  );
}
