import type { MessageId, ScopedThreadRef } from "@t3tools/contracts";

import ChatView from "../components/ChatView";
import { BackgroundThreadContext } from "../components/chat/backgroundThread";
import { ComposerHandleContext } from "../composerHandleContext";
import type { SideChatParentPanel } from "../lib/sideChatPane";
import { BotReplyRootContext } from "./BotChat";

/** One reply thread of a bot, with the chat's own timeline and composer. */
export function BotReplyPane(props: {
  threadRef: ScopedThreadRef;
  replyTo: MessageId;
  parentPanel: SideChatParentPanel;
}) {
  return (
    <BotReplyRootContext value={props.replyTo}>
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
