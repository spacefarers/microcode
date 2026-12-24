import { useNavigation } from "@react-navigation/native";
import type { MessageId, ScopedThreadRef } from "@t3tools/contracts";
import { use } from "react";

import {
  ThreadInspectorNavigationContext,
  useOpenThreadInspector,
} from "../features/threads/thread-inspector-navigation";

/** Opens a reply thread of a bot: beside the conversation where an iPad has a pane, else on top. */
export function useOpenBotReplies() {
  const navigation = useNavigation();
  const openInspector = useOpenThreadInspector();
  const openInInspector = use(ThreadInspectorNavigationContext);
  return ({ environmentId, threadId }: ScopedThreadRef, replyTo: MessageId) => {
    const thread = { environmentId, threadId };
    const target = { type: "thread" as const, ...thread, replyTo };
    if (openInInspector) openInInspector(target);
    else if (!openInspector(thread, target))
      navigation.navigate("ThreadReplies", { ...thread, replyTo });
  };
}
