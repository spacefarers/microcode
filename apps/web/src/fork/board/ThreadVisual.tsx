import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  type BoardFrameMessage,
  boardFrameUrl,
  readBoardFrameMessage,
  watchElements,
} from "@t3tools/shared/fork/boardFrame";
import { type PieceMessage, readPieceMessage } from "@t3tools/shared/fork/piecePage";
import { readHtmlRenderContentHeight } from "@t3tools/shared/htmlRender";
import { htmlRenderFromToolItem } from "@t3tools/shared/toolOutput";
import * as DateTime from "effect/DateTime";
import { createContext, useContext, useEffect, useEffectEvent, useRef } from "react";

import { HtmlRenderFrame } from "../../components/chat/HtmlRenderFrame";
import { useThreadVisibleTurnItems } from "../../state/entities";
import { pageSaid } from "./anchors";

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

/**
 * What a live visual's page passes on so the canvas moves as if the page were part of it, with
 * points already in window coordinates.
 */
export const BoardInput = createContext<
  | ((
      message: Extract<BoardFrameMessage, { type: "wheel" | "pointer" | "press" | "space" }>,
    ) => void)
  | null
>(null);

/** Hears what a sandboxed page on the Board passes on, and how much wider than its frame it is. */
export function useBoardFrame(
  frame: React.RefObject<HTMLIFrameElement | null>,
  on: {
    readonly overflow?: ((pixels: number) => void) | undefined;
    readonly height?: ((height: number, now: number) => void) | undefined;
    readonly piece?: ((message: PieceMessage) => void) | undefined;
    /** The ids of the elements comments sit on. */
    readonly watch?: readonly string[] | undefined;
    /** Something those comments sit on moved. */
    readonly onMoved?: (() => void) | undefined;
  },
) {
  const input = useContext(BoardInput);
  const names = JSON.stringify([...new Set(on.watch)].toSorted());
  const receive = useEffectEvent((event: MessageEvent) => {
    const element = frame.current;
    if (!element || event.source !== element.contentWindow) return;
    const height = readHtmlRenderContentHeight(event.data);
    if (height !== undefined) return on.height?.(height, event.timeStamp);
    const piece = on.piece && readPieceMessage(event.data);
    if (piece) return on.piece?.(piece);
    const message = readBoardFrameMessage(event.data);
    if (message === null) return;
    if (message.type === "boxes") {
      pageSaid(element, message.boxes);
      return on.onMoved?.();
    }
    if (message.type === "ready")
      return element.contentWindow?.postMessage(watchElements(JSON.parse(names)), "*");
    // Whoever asked listens for its answer.
    if (message.type === "element") return;
    if (message.type === "width") {
      on.overflow?.(message.width - element.clientWidth);
      return;
    }
    if (message.type === "space") {
      // Its keys count only while the person is in the page; letting go always does.
      if (!message.down || document.activeElement === element) input?.(message);
      return;
    }
    // The page can say anything, so whatever it reports counts as being inside it.
    const box = element.getBoundingClientRect();
    const scale = box.width / element.offsetWidth;
    const inside = (at: number, size: number) => Math.min(size, Math.max(0, at)) * scale;
    input?.({
      ...message,
      x: box.left + inside(message.x, element.offsetWidth),
      y: box.top + inside(message.y, element.offsetHeight),
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the sandboxed page which of its elements have comments
  useEffect(() => {
    frame.current?.contentWindow?.postMessage(watchElements(JSON.parse(names)), "*");
  }, [frame, names]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for what the sandboxed page passes on
  useEffect(() => {
    const listen = (event: MessageEvent) => receive(event);
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, []);
}

/** Shows a render found by useLatestRender, at its page's full height. */
export function RenderView(props: {
  found: NonNullable<ReturnType<typeof useLatestRender>>;
  /** The page is this many pixels wider than its frame. */
  onOverflow?: (pixels: number, render: string) => void;
  watch?: readonly string[] | undefined;
  onMoved?: () => void;
}) {
  const { found } = props;
  const { attachmentId, height } = found.render;
  const frame = useRef<HTMLIFrameElement>(null);
  useBoardFrame(frame, {
    overflow: (pixels) => props.onOverflow?.(pixels, attachmentId),
    watch: props.watch,
    onMoved: props.onMoved,
  });
  return (
    <HtmlRenderFrame
      key={attachmentId}
      environmentId={found.environmentId}
      htmlRender={found.render}
      threadRef={found.threadRef}
      frameRef={frame}
      pageUrl={(url) => boardFrameUrl(url, height, window.location.href)}
    />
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
