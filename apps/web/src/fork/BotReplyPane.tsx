import type { MessageId, ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useEffect } from "react";

import ChatView from "../components/ChatView";
import { BackgroundThreadContext } from "../components/chat/backgroundThread";
import { Button } from "../components/ui/button";
import { ComposerHandleContext } from "../composerHandleContext";
import type { SideChatParentPanel } from "../lib/sideChatPane";
import { BotReplyRootContext, markRepliesRead, useBotChatFooter } from "./BotChat";

/** One reply thread of a bot, with the chat's own timeline and composer. */
export function BotReplyPane(props: {
  threadRef: ScopedThreadRef;
  replyTo: MessageId;
  parentPanel: SideChatParentPanel;
  onClose: () => void;
}) {
  const gt = useGT();
  return (
    <BotReplyRootContext value={props.replyTo}>
      <ReadMark threadRef={props.threadRef} replyTo={props.replyTo} />
      <div data-bot-replies={props.replyTo} className="flex h-full min-h-0 flex-col">
        <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border pr-1 pl-3">
          <h2 className="min-w-0 flex-1 truncate text-xs font-medium">
            <T>Replies</T>
          </h2>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={gt`Close replies`}
            onClick={props.onClose}
          >
            <XIcon />
          </Button>
        </div>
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
