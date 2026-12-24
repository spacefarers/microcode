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
import {
  BotChatProvider,
  botChatViewKey,
  BotReplyWork,
  useBotChatRows,
  useMarkRepliesRead,
  useOwnCitation,
  useOwnMessages,
  useRepliesFromStart,
  withoutEarlier,
} from "../../fork/BotChat"; // microcode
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
  // microcode: a bot's conversation shows what was said, and a reply panel one thread of it
  const allTurnItems = useTimelineVisibleTurnItems(threadDetailRef);
  const optimisticMessages = useOwnMessages(entriesInput.optimisticMessages);
  const { rows: visibleTurnItems, chat } = useBotChatRows(
    threadDetailRef,
    allTurnItems,
    optimisticMessages,
  );
  const citationRequest = useOwnCitation(
    chat,
    allTurnItems,
    visibleTurnItems,
    timelineProps.citationRequest,
  );
  useRepliesFromStart(chat, timelineProps.historyControls);
  useMarkRepliesRead(chat);
  const activeThreadKey = botChatViewKey(threadKey, chat);
  const remembered = peekRememberedThreadTimeline<ReadonlyArray<TimelineEntry>>(activeThreadKey);
  const serverEntries = useIncrementalTimelineEntries(
    activeThreadKey,
    {
      ...entriesInput,
      optimisticMessages, // microcode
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
    <BotChatProvider chat={chat}>
      <MessagesTimeline
        {...timelineProps}
        citationRequest={citationRequest} // microcode
        // microcode: no working line but a mark, and a list position of its own for each view
        {...(chat === null
          ? {}
          : {
              isWorking: false,
              conversation: true,
              // Rewinding counts turns, and some have no message here.
              supportsConversationRollback: false,
              displayThreadKey: activeThreadKey ?? timelineProps.routeThreadKey,
              // A reply thread has a first message, though it may still be on its way.
              ...(chat.root === null ? {} : { hideEmptyPlaceholder: true }),
              ...(chat.root !== null && chat.work.has(chat.root)
                ? {
                    footer: (
                      <>
                        <BotReplyWork chat={chat} />
                        {timelineProps.footer}
                      </>
                    ),
                  }
                : {}),
              ...(chat.root !== null && chat.isWhole
                ? { historyControls: withoutEarlier(timelineProps.historyControls) }
                : {}),
            })}
        syncing={syncing}
        timelineEntries={displayedEntries}
      />
    </BotChatProvider>
  );
}
