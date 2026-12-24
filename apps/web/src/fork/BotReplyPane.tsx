import type { MessageId, ScopedThreadRef } from "@t3tools/contracts";
import { useEffect } from "react";

import ChatView from "../components/ChatView";
import { BackgroundThreadContext } from "../components/chat/backgroundThread";
import { ComposerHandleContext } from "../composerHandleContext";
import type { SideChatParentPanel } from "../lib/sideChatPane";
import { BotReplyRootContext, markRepliesRead, useBotChatFooter } from "./BotChat";

/** One reply thread of a bot, with the chat's own timeline and composer. */
export function BotReplyPane(props: {
  threadRef: ScopedThreadRef;
  replyTo: MessageId;
  parentPanel: SideChatParentPanel;
}) {
  return (
    <BotReplyRootContext value={props.replyTo}>
      <ReadMark threadRef={props.threadRef} replyTo={props.replyTo} />
      <div data-bot-replies={props.replyTo} className="flex h-full min-h-0 flex-col">
        <BackgroundThreadContext value>
          <ComposerHandleContext value={null}>
            <ChatView
              environmentId={props.threadRef.environmentId}
              threadId={props.threadRef.threadId}
              routeKind="server"
              embedded={props.parentPanel}
            />
          </ComposerHandleContext>
        </BackgroundThreadContext>
      </div>
    </BotReplyRootContext>
  );
}

function ReadMark({ threadRef, replyTo }: { threadRef: ScopedThreadRef; replyTo: MessageId }) {
  const lastAt = useBotChatFooter(threadRef)?.lastAt ?? 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records in local storage what the open panel has shown
  useEffect(() => {
    if (lastAt > 0) markRepliesRead(threadRef, replyTo, lastAt);
  }, [threadRef, replyTo, lastAt]);
  return null;
}
