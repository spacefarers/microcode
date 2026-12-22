import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { htmlRenderFromToolItem } from "@t3tools/shared/toolOutput";
import * as DateTime from "effect/DateTime";

import { HtmlRenderFrame } from "../../components/chat/HtmlRenderFrame";
import { useThreadVisibleTurnItems } from "../../state/entities";

/**
 * The last visual a thread rendered with `html_render`, after `since` when given, so what a bot
 * made shows on the Board and not only in its thread.
 */
export function ThreadVisual(props: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  since?: DateTime.Utc;
}) {
  const threadRef = scopeThreadRef(props.environmentId, props.threadId);
  const items = useThreadVisibleTurnItems(threadRef);
  const after = props.since ? DateTime.toEpochMillis(props.since) : 0;
  const render = items
    .toReversed()
    .flatMap(({ item }) =>
      item.type === "dynamic_tool" &&
      item.status === "completed" &&
      DateTime.toEpochMillis(item.updatedAt) > after
        ? [htmlRenderFromToolItem(item)]
        : [],
    )
    .find((found) => found !== undefined);
  if (!render) return null;
  return (
    <div className="my-1.5 overflow-hidden rounded-md border">
      <HtmlRenderFrame
        environmentId={props.environmentId}
        htmlRender={render}
        threadRef={threadRef}
      />
    </div>
  );
}
