import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { htmlRenderFromToolItem } from "@t3tools/shared/toolOutput";
import * as DateTime from "effect/DateTime";

import { HtmlRenderFrame } from "../../components/chat/HtmlRenderFrame";
import { useThreadVisibleTurnItems } from "../../state/entities";

interface ThreadRef {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

/** The last visual a thread rendered with `html_render`, after `since` (epoch ms) when given. */
export function useLatestRender(thread: ThreadRef | null, since = 0) {
  const threadRef = thread && scopeThreadRef(thread.environmentId, thread.threadId);
  const items = useThreadVisibleTurnItems(threadRef);
  if (!thread || !threadRef) return null;
  for (const { item } of items.toReversed()) {
    if (item.type !== "dynamic_tool" || item.status !== "completed") continue;
    const at = DateTime.toEpochMillis(item.updatedAt);
    if (at <= since) continue;
    const render = htmlRenderFromToolItem(item);
    if (render) return { environmentId: thread.environmentId, threadRef, render, at };
  }
  return null;
}

/** Shows a render found by useLatestRender. */
export function RenderView(props: { found: NonNullable<ReturnType<typeof useLatestRender>> }) {
  const { found } = props;
  return (
    <div className="my-1.5 overflow-hidden rounded-md border">
      <HtmlRenderFrame
        environmentId={found.environmentId}
        htmlRender={found.render}
        threadRef={found.threadRef}
      />
    </div>
  );
}

/**
 * The last visual a thread rendered with `html_render`, after `since` when given, so what a bot
 * made shows on the Board and not only in its thread.
 */
export function ThreadVisual(props: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  since?: DateTime.Utc;
}) {
  const found = useLatestRender(props, props.since ? DateTime.toEpochMillis(props.since) : 0);
  return found ? <RenderView found={found} /> : null;
}
