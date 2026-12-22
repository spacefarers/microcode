import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import type * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";

import ChatMarkdown from "../../components/ChatMarkdown";
import { Spinner } from "../../components/ui/spinner";
import { Textarea } from "../../components/ui/textarea";
import { cn } from "../../lib/utils";
import { readProject } from "../../state/entities";
import { useEnvironmentThread } from "../../state/threads";
import { type CommentHome, useSendComment } from "./boardBot";
import { answerSince, linkedThreads, pinExchanges, withQuote } from "./boardThread";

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
});
export type Pin = typeof Pin.Type;

export interface PinActions {
  readonly open: string | null;
  readonly toggle: (pin: Pin, seen: number) => void;
  readonly sent: (pin: Pin, sent: { thread: ThreadId; messageId: string }) => void;
  readonly close: (pin: Pin, seen: number) => void;
  readonly resolve: (pin: Pin) => void;
  readonly openThread: (thread: { environmentId: EnvironmentId; id: ThreadId }) => void;
}

/** A pin's marker and, while open, its conversation: every exchange, then a box to reply. */
export function PinView(props: {
  pin: Pin;
  /** Who started it, for a bot's pin. */
  from?: string;
  actions: PinActions;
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
  const markdown = {
    cwd: readProject(scopeProjectRef(environmentId, pin.projectId))?.workspaceRoot,
    environmentId,
    ...(thread ? { threadRef: scopeThreadRef(environmentId, thread) } : {}),
  };
  return (
    <>
      <button
        type="button"
        aria-label={gt`Comment`}
        aria-expanded={open}
        className={cn(
          "absolute z-10 flex size-6 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full rounded-bl-none border-2 border-background font-mono text-2xs text-primary-foreground shadow",
          pin.from ? "bg-info" : "bg-primary",
        )}
        style={{ left: props.left, top: props.top }}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => actions.toggle(pin, answered)}
      >
        {exchanges.length || "+"}
        {!open && answered > pin.seen ? (
          <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-info" />
        ) : null}
      </button>
      {open ? (
        <div
          data-board-pin
          className="absolute z-20 ms-4 -mt-3 w-80 rounded-lg border bg-popover p-2.5 text-sm shadow-md"
          style={{ left: props.left, top: props.top }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <p className="mb-1 text-muted-foreground text-xs">
            {props.from ? gt`From ${{ bot: props.from }}` : gt`To the Board bot`}
          </p>
          {exchanges.map((exchange) => (
            <div key={exchange.messageId} className="mb-1.5">
              {exchange.text !== null ? (
                <p className="whitespace-pre-wrap">
                  <span className="me-1.5 font-mono text-2xs text-muted-foreground uppercase">
                    <T>You</T>
                  </span>
                  {exchange.text}
                </p>
              ) : null}
              {exchange.reply !== null ? (
                <>
                  <ChatMarkdown text={exchange.reply} isStreaming={!exchange.done} {...markdown} />
                  {exchange.done
                    ? linkedThreads(exchange.reply).map((routed) => (
                        <RoutedAnswer
                          key={`${routed.environmentId}:${routed.id}`}
                          environmentId={EnvironmentId.make(routed.environmentId)}
                          threadId={ThreadId.make(routed.id)}
                          since={exchange.sentAt}
                        />
                      ))
                    : null}
                </>
              ) : exchange.done ? (
                <p className="text-muted-foreground text-xs">
                  <T>Ended without a reply.</T>
                </p>
              ) : null}
            </div>
          ))}
          {exchanges.some((exchange) => !exchange.done) ? (
            <p className="mb-1 flex items-center gap-1.5 text-muted-foreground text-xs">
              <Spinner className="size-3" />
              <T>Bot is replying…</T>
            </p>
          ) : null}
          <MessageBox
            home={pin}
            placeholder={exchanges.length === 0 ? gt`Comment…` : gt`Reply…`}
            quote={pin.quote ?? exchanges[0]?.text ?? exchanges[0]?.reply ?? null}
            onSent={(sent) => actions.sent(pin, sent)}
            onEscape={() => actions.close(pin, answered)}
          />
          {thread && exchanges.length > 0 ? (
            <div className="flex gap-3 text-muted-foreground text-xs">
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
      ) : null}
    </>
  );
}

/** Closes the loop: the answer of a thread the request went to, once it has one. */
function RoutedAnswer(props: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  since: DateTime.Utc;
}) {
  const { environmentId, threadId } = props;
  const projection = Option.getOrUndefined(useEnvironmentThread(environmentId, threadId).data);
  if (!projection) return null;
  const answer = answerSince(projection, props.since);
  return (
    <div className="mt-1.5 border-s-2 border-info/60 ps-2">
      <p className="mb-0.5 truncate text-muted-foreground text-xs">{projection.thread.title}</p>
      {answer !== null ? (
        <ChatMarkdown
          text={answer}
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

function MessageBox(props: {
  home: CommentHome;
  placeholder: string;
  quote: string | null;
  onSent: (sent: { thread: ThreadId; messageId: string }) => void;
  onEscape: () => void;
}) {
  const sendComment = useSendComment();
  const [draft, setDraft] = useState("");
  const send = async () => {
    if (draft.trim() === "") return;
    const sent = await sendComment(props.home, withQuote(props.quote, draft));
    if (!sent) return;
    setDraft("");
    props.onSent(sent);
  };
  return (
    <Textarea
      className="my-1.5"
      size="sm"
      // Plain autoFocus would scroll the canvas to bring the box into view.
      ref={(element) => element?.focus({ preventScroll: true })}
      value={draft}
      placeholder={props.placeholder}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          props.onEscape();
        } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault();
          void send();
        }
      }}
    />
  );
}
