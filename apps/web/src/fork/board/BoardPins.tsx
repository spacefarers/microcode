import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, type ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import type * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";

import ChatMarkdown from "../../components/ChatMarkdown";
import { Spinner } from "../../components/ui/spinner";
import {
  composerMainSurfaceClassName,
  ComposerSurface,
} from "../../components/chat/ComposerSurface";
import {
  composerSendButtonClassName,
  composerSendButtonColorClassName,
} from "../../components/chat/ComposerPrimaryActions";
import { animateSentMessage, markMessageForEntrance } from "../../components/chat/sendFlight";
import { cn } from "../../lib/utils";
import { BotHighlightLabel, botHighlightClass } from "../BotHighlight";
import { readProject } from "../../state/entities";
import { useEnvironmentThread } from "../../state/threads";
import { type CommentHome, useSendComment } from "./boardBot";
import { answerSince, asShown, pinExchanges, withQuote } from "./boardThread";
import { ThreadVisual } from "./ThreadVisual";

/**
 * A comment dropped with Space: on a card it keeps its offset as the card moves, on the canvas it
 * stays put. Its messages and replies live in one thread: the Board bot's, or the bot's that
 * started it.
 */
export const Pin = Schema.Struct({
  id: Schema.String,
  environmentId: EnvironmentId,
  projectId: ProjectId,
  /** The thread its messages go to; none until the first one is sent. */
  thread: Schema.NullOr(ThreadId),
  /** The card it sits on, or none on the open canvas. */
  card: Schema.NullOr(Schema.String),
  /** Where it was left and the text under it, quoted by its messages. */
  quote: Schema.NullOr(Schema.String),
  /** Offset in the card, or canvas position. */
  x: Schema.Number,
  y: Schema.Number,
  messageIds: Schema.Array(Schema.String),
  /** Replies the person has seen. */
  seen: Schema.Number,
  /** The bot message that started it, when the bot did. */
  from: Schema.optional(Schema.String),
  resolved: Schema.optional(Schema.Boolean),
  /** The person put it here, so a bot's pin leaves the card's edge. */
  placed: Schema.optional(Schema.Boolean),
  /** Earlier threads of the conversation, before a reply followed it to the bot it was handed to. */
  before: Schema.optional(
    Schema.Array(
      Schema.Struct({
        thread: ThreadId,
        messageIds: Schema.Array(Schema.String),
        /** When it was handed on, epoch ms; later answers belong to the next thread. */
        until: Schema.Number,
      }),
    ),
  ),
});
export type Pin = typeof Pin.Type;

export interface PinActions {
  readonly open: string | null;
  readonly toggle: (pin: Pin, seen: number) => void;
  readonly sent: (pin: Pin, sent: { thread: ThreadId; messageId: string }) => void;
  readonly close: (pin: Pin, seen: number) => void;
  readonly resolve: (pin: Pin) => void;
  readonly openThread: (thread: { environmentId: EnvironmentId; id: ThreadId }) => void;
  readonly zoom: () => number;
  /** Threads a reply handed the comment to: its thread links, or the bot it names. */
  readonly routes: (reply: string) => readonly { environmentId: string; id: string }[];
  /** Puts the pin wherever it was dropped: on the card there, or on the canvas. */
  readonly move: (pin: Pin, at: { x: number; y: number }) => void;
}

const DRAG_THRESHOLD = 4;

/**
 * Follows a press that moves a few pixels, painting only the element's transform; a shorter one
 * stays a click. `onDrop` gets where the element's origin, the pin's point, landed on screen.
 */
function dragElement(
  event: ReactPointerEvent<HTMLElement>,
  zoom: number,
  onDrop: (at: { x: number; y: number }) => void,
) {
  if (event.button !== 0) return;
  const element = event.currentTarget;
  const start = { x: event.clientX, y: event.clientY };
  let dragging = false;
  const move = (next: PointerEvent) => {
    const dx = next.clientX - start.x;
    const dy = next.clientY - start.y;
    if (!dragging && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    dragging = true;
    // Lets the drop find what is under the pin rather than the dragged element.
    element.style.pointerEvents = "none";
    element.style.transform = `translate(${dx / zoom}px, ${dy / zoom}px)`;
  };
  const end = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    if (!dragging) return;
    const swallow = (click: MouseEvent) => click.stopPropagation();
    window.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", swallow, { capture: true }));
    const landed = element.getBoundingClientRect();
    onDrop({ x: landed.left, y: landed.top });
    element.style.pointerEvents = "";
    element.style.transform = "";
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
}

/** Unsent text of each comment, kept while its box is closed. */
const drafts = new Map<string, string>();
export const hasDraft = (pinId: string) => (drafts.get(pinId) ?? "").trim() !== "";
/** Sent messages waiting for their row, so the text can fly into it. */
const flights = new Map<string, object>();

/** A pin's marker and, while open, its conversation: every exchange, then a box to reply. */
export function PinView(props: {
  pin: Pin;
  /** Who started it, for a bot's pin. */
  from?: string;
  actions: PinActions;
  selected?: boolean;
  left: number | string;
  top: number;
}) {
  const gt = useGT();
  const { pin, actions } = props;
  const { environmentId, thread } = pin;
  const projection = Option.getOrUndefined(useEnvironmentThread(environmentId, thread).data);
  const exchanges = projection ? pinExchanges(projection, pin.messageIds, pin.from) : [];
  const answered = exchanges.filter((exchange) => exchange.done).length;
  const open = actions.open === pin.id;
  // Once a reply names the bot it handed the comment to, answers go to that bot.
  const last = exchanges.at(-1);
  const handedTo = last?.done && last.reply ? (actions.routes(last.reply)[0] ?? null) : null;
  const handed = Option.getOrUndefined(
    useEnvironmentThread(
      handedTo ? EnvironmentId.make(handedTo.environmentId) : null,
      handedTo ? ThreadId.make(handedTo.id) : null,
    ).data,
  );
  const asking =
    last?.done === true &&
    (handedTo
      ? handed !== undefined && answerSince(handed, last.sentAt)?.question === true
      : last.reply !== null && asShown(last.reply).question);
  const markdown = {
    cwd: readProject(scopeProjectRef(environmentId, pin.projectId))?.workspaceRoot,
    environmentId,
    ...(thread ? { threadRef: scopeThreadRef(environmentId, thread) } : {}),
  };
  const close = useEffectEvent(() => actions.close(pin, answered));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a press anywhere outside the open comment, or Escape, closes it
  useEffect(() => {
    if (!open) return;
    const press = (event: PointerEvent) => {
      if (!(event.target as Element).closest(`[data-board-pin="${pin.id}"]`)) close();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("pointerdown", press, { capture: true });
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", press, { capture: true });
      window.removeEventListener("keydown", key);
    };
  }, [open, pin.id]);
  return (
    <div
      data-board-pin={pin.id}
      className={cn("absolute", open ? "z-20" : "z-10")}
      style={{ left: props.left, top: props.top }}
      onPointerDown={(event) => {
        event.stopPropagation();
        // The bubble, the header and the frame move the comment; the text and box keep the pointer.
        const target = event.target as Element;
        if (!target.closest("[data-pin-grip]") || target.closest("[data-pin-body]")) return;
        dragElement(event, actions.zoom(), (at) => actions.move(pin, at));
      }}
    >
      <button
        type="button"
        data-pin-grip
        aria-label={gt`Comment`}
        aria-expanded={open}
        className={cn(
          "absolute flex size-6 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full rounded-bl-none border-2 border-background font-mono text-2xs text-primary-foreground shadow",
          pin.from && !asking ? "bg-info" : "bg-primary",
          props.selected && "ring-2 ring-primary ring-offset-1 ring-offset-background",
        )}
        onClick={() => actions.toggle(pin, answered)}
      >
        {asking ? "?" : exchanges.length || "+"}
        {asking || (!open && answered > pin.seen) ? (
          <span
            className={cn(
              "absolute -top-0.5 -right-0.5 size-2 rounded-full",
              asking ? "bg-primary ring-2 ring-background" : "bg-info",
            )}
          />
        ) : null}
      </button>
      {open ? (
        <div
          data-pin-grip
          className="absolute -top-3 left-4 w-80 cursor-grab rounded-2xl border bg-popover p-2.5 text-sm shadow-md"
        >
          <p className="mb-1.5 text-muted-foreground text-xs">
            {props.from ? gt`From ${{ bot: props.from }}` : gt`To the Board bot`}
          </p>
          <div data-pin-body className="cursor-auto">
            {(pin.before ?? []).map((leg, index) => (
              <EarlierLeg
                key={leg.thread}
                environmentId={environmentId}
                projectId={pin.projectId}
                leg={leg}
                routes={actions.routes}
                {...(index === 0 && pin.from ? { from: pin.from } : {})}
              />
            ))}
            <Exchanges exchanges={exchanges} markdown={markdown} routes={actions.routes} current />
            {exchanges.some((exchange) => !exchange.done) ? (
              <p className="mb-1 flex items-center gap-1.5 text-muted-foreground text-xs">
                <Spinner className="size-3" />
                <T>Bot is replying…</T>
              </p>
            ) : null}
            <MessageBox
              pinId={pin.id}
              home={
                handedTo
                  ? {
                      ...pin,
                      environmentId: EnvironmentId.make(handedTo.environmentId),
                      thread: ThreadId.make(handedTo.id),
                    }
                  : pin
              }
              placeholder={exchanges.length === 0 ? gt`Comment…` : gt`Reply…`}
              quote={pin.quote ?? exchanges[0]?.text ?? exchanges[0]?.reply ?? null}
              onSent={(sent) => actions.sent(pin, sent)}
            />
            {thread && exchanges.length > 0 ? (
              <div className="mt-1.5 flex gap-3 text-muted-foreground text-xs">
                <button
                  type="button"
                  className="cursor-pointer hover:text-foreground"
                  onClick={() => actions.openThread({ environmentId, id: thread })}
                >
                  <T>Open in thread</T>
                </button>
                <button
                  type="button"
                  className="cursor-pointer hover:text-foreground"
                  onClick={() => actions.resolve(pin)}
                >
                  <T>Resolve</T>
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

type Exchange = ReturnType<typeof pinExchanges>[number];
type Markdown = {
  cwd: string | undefined;
  environmentId: EnvironmentId;
  threadRef?: ScopedThreadRef;
};

/**
 * Each message the person sent, as the chat shows theirs, and the reply under it with the label a
 * bot wrote ("Result:", "Question:") shown as the bot conversation shows it, not as text.
 */
function Exchanges(props: {
  exchanges: readonly Exchange[];
  markdown: Markdown;
  routes: PinActions["routes"];
  /** The thread replies go to now; an earlier one's questions were answered elsewhere. */
  current?: boolean;
  until?: number;
}) {
  return props.exchanges.map((exchange, index) => {
    const shown = exchange.reply === null ? null : asShown(exchange.reply, exchange.done);
    const highlight = {
      mark:
        shown?.question && props.current && index === props.exchanges.length - 1
          ? ("asking" as const)
          : exchange.done
            ? ("reply" as const)
            : null,
      text: shown?.body ?? "",
    };
    return (
      <div key={exchange.messageId} className="mb-1.5">
        {exchange.text !== null ? (
          <div className="mb-1.5 flex justify-end">
            <p
              className="max-w-[85%] whitespace-pre-wrap rounded-2xl bg-message px-3 py-2 text-message-foreground"
              ref={(bubble) => {
                const flight = flights.get(exchange.messageId);
                if (!bubble || !flight) return;
                flights.delete(exchange.messageId);
                animateSentMessage(flight, bubble);
              }}
            >
              {exchange.text}
            </p>
          </div>
        ) : null}
        {shown !== null ? (
          <div className={cn(botHighlightClass(highlight))}>
            <BotHighlightLabel shown={highlight} />
            <ChatMarkdown text={shown.body} isStreaming={!exchange.done} {...props.markdown} />
            {exchange.done
              ? props
                  .routes(exchange.reply!)
                  .map((routed) => (
                    <RoutedAnswer
                      key={`${routed.environmentId}:${routed.id}`}
                      environmentId={EnvironmentId.make(routed.environmentId)}
                      threadId={ThreadId.make(routed.id)}
                      since={exchange.sentAt}
                      current={props.current === true && index === props.exchanges.length - 1}
                      {...(props.until === undefined ? {} : { until: props.until })}
                    />
                  ))
              : null}
          </div>
        ) : exchange.done ? (
          <p className="text-muted-foreground text-xs">
            <T>Ended without a reply.</T>
          </p>
        ) : null}
      </div>
    );
  });
}

/** The comment's conversation in a thread it has since left, read live like the current one. */
function EarlierLeg(props: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  leg: NonNullable<Pin["before"]>[number];
  routes: PinActions["routes"];
  from?: string;
}) {
  const { environmentId, leg } = props;
  const projection = Option.getOrUndefined(useEnvironmentThread(environmentId, leg.thread).data);
  if (!projection) return null;
  return (
    <Exchanges
      exchanges={pinExchanges(projection, leg.messageIds, props.from)}
      markdown={{
        cwd: readProject(scopeProjectRef(environmentId, props.projectId))?.workspaceRoot,
        environmentId,
        threadRef: scopeThreadRef(environmentId, leg.thread),
      }}
      routes={props.routes}
      until={leg.until}
    />
  );
}

/** Closes the loop: the answer of a thread the request went to, once it has one. */
function RoutedAnswer(props: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  since: DateTime.Utc;
  /** Its question still waits on the person here. */
  current: boolean;
  until?: number;
}) {
  const { environmentId, threadId } = props;
  const projection = Option.getOrUndefined(useEnvironmentThread(environmentId, threadId).data);
  if (!projection) return null;
  const answer = answerSince(projection, props.since, props.until);
  const highlight = {
    mark: answer?.question && props.current ? ("asking" as const) : null,
    text: answer?.body ?? "",
  };
  return (
    <div
      className={cn("mt-1.5 border-s-2 border-info/60 ps-2", highlight.mark && "border-primary")}
    >
      <p className="mb-0.5 truncate text-muted-foreground text-xs">{projection.thread.title}</p>
      <ThreadVisual environmentId={environmentId} threadId={threadId} since={props.since} />
      <BotHighlightLabel shown={highlight} />
      {answer !== null ? (
        <ChatMarkdown
          text={answer.body}
          cwd={undefined}
          environmentId={environmentId}
          threadRef={scopeThreadRef(environmentId, threadId)}
        />
      ) : (
        <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
          <Spinner className="size-3" />
          <T>Working on it…</T>
        </p>
      )}
    </div>
  );
}

/** The chat composer's surface and send button, sized for a comment, and its send motion. */
function MessageBox(props: {
  pinId: string;
  home: CommentHome;
  placeholder: string;
  quote: string | null;
  onSent: (sent: { thread: ThreadId; messageId: string }) => void;
}) {
  const gt = useGT();
  const sendComment = useSendComment();
  const [draft, setDraft] = useState(() => drafts.get(props.pinId) ?? "");
  const surface = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const write = (text: string) => {
    drafts.set(props.pinId, text);
    setDraft(text);
  };
  const send = async () => {
    if (draft.trim() === "") return;
    const flight = {};
    if (field.current) markMessageForEntrance(flight, surface.current, textStart(field.current));
    const sent = await sendComment(props.home, withQuote(props.quote, draft));
    if (!sent) return;
    flights.set(sent.messageId, flight);
    drafts.delete(props.pinId);
    setDraft("");
    props.onSent(sent);
  };
  return (
    <ComposerSurface.Shell>
      <div ref={surface} className={composerMainSurfaceClassName()}>
        <div className="flex items-end gap-2 rounded-2xl p-1.5 ps-3">
          <textarea
            ref={(element) => {
              field.current = element;
              // Plain autoFocus would scroll the canvas to bring the box into view.
              if (element && document.activeElement !== element)
                element.focus({ preventScroll: true });
            }}
            rows={1}
            className="field-sizing-content max-h-40 min-h-8 flex-1 resize-none self-center bg-transparent py-1.5 text-sm outline-none placeholder:text-placeholder"
            value={draft}
            placeholder={props.placeholder}
            onChange={(event) => write(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void send();
              }
            }}
          />
          <button
            type="button"
            className={cn(
              composerSendButtonClassName,
              composerSendButtonColorClassName,
              "sm:size-7",
            )}
            disabled={draft.trim() === ""}
            aria-label={gt`Send`}
            onClick={() => void send()}
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
              <path
                d="M7 11.5V2.5M7 2.5L3 6.5M7 2.5L11 6.5"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      </div>
    </ComposerSurface.Shell>
  );
}

/** Where a text field's first line starts, inside its padding. */
function textStart(field: HTMLTextAreaElement) {
  const rect = field.getBoundingClientRect();
  const style = getComputedStyle(field);
  const left = rect.left + parseFloat(style.paddingLeft);
  const top = rect.top + parseFloat(style.paddingTop);
  return new DOMRect(
    left,
    top,
    rect.right - parseFloat(style.paddingRight) - left,
    parseFloat(style.lineHeight) || 20,
  );
}
