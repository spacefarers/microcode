import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { T, useGT } from "gt-react";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";

import ChatMarkdown from "../../components/ChatMarkdown";
import { Spinner } from "../../components/ui/spinner";
import { Textarea } from "../../components/ui/textarea";
import { cn, newMessageId } from "../../lib/utils";
import { readProject } from "../../state/entities";
import { threadEnvironment, useEnvironmentThread } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { pinExchanges, withQuote } from "./boardThread";

/**
 * A comment dropped with Space: on a card it keeps its offset as the card moves, on the canvas it
 * stays put. Its messages and replies live in the bot's thread.
 */
export const Pin = Schema.Struct({
  id: Schema.String,
  /** The bot its messages go to. */
  bot: Schema.String,
  /** Sits on that bot's card rather than the canvas. */
  card: Schema.Boolean,
  /** The text it was dropped on, quoted by its messages. */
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
  readonly sent: (pin: Pin, messageId: string) => void;
  readonly close: (pin: Pin, seen: number) => void;
  readonly resolve: (pin: Pin) => void;
  readonly openThread: (thread: EnvironmentThreadShell) => void;
}

/** A pin's marker and, while open, its conversation: every exchange, then a box to reply. */
export function PinView(props: {
  pin: Pin;
  thread: EnvironmentThreadShell;
  botName: string;
  actions: PinActions;
  left: number | string;
  top: number;
}) {
  const gt = useGT();
  const { pin, thread, actions } = props;
  const projection = Option.getOrUndefined(
    useEnvironmentThread(thread.environmentId, thread.id).data,
  );
  const exchanges = projection ? pinExchanges(projection, pin.messageIds, pin.from) : [];
  const answered = exchanges.filter((exchange) => exchange.done).length;
  const open = actions.open === pin.id;
  const markdown = {
    cwd: readProject(scopeProjectRef(thread.environmentId, thread.projectId))?.workspaceRoot,
    environmentId: thread.environmentId,
    threadRef: scopeThreadRef(thread.environmentId, thread.id),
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
            {pin.from ? gt`From ${{ bot: props.botName }}` : gt`To ${{ bot: props.botName }}`}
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
                <ChatMarkdown text={exchange.reply} isStreaming={!exchange.done} {...markdown} />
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
            thread={thread}
            placeholder={exchanges.length === 0 ? gt`Comment…` : gt`Reply…`}
            quote={pin.quote ?? exchanges[0]?.text ?? exchanges[0]?.reply ?? null}
            onSent={(messageId) => actions.sent(pin, messageId)}
            onEscape={() => actions.close(pin, answered)}
          />
          {exchanges.length > 0 ? (
            <div className="flex gap-3 text-muted-foreground text-xs">
              <button
                type="button"
                className="cursor-pointer hover:text-foreground"
                onClick={() => actions.openThread(thread)}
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

/** Sends an ordinary message in its own turn, so that turn's reply answers it. */
function MessageBox(props: {
  thread: EnvironmentThreadShell;
  placeholder: string;
  quote: string | null;
  onSent: (messageId: string) => void;
  onEscape: () => void;
}) {
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn);
  const [draft, setDraft] = useState("");
  const { thread } = props;
  const send = async () => {
    if (draft.trim() === "") return;
    const messageId = newMessageId();
    const result = await startTurn({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        message: { messageId, role: "user", text: withQuote(props.quote, draft), attachments: [] },
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
        dispatchMode: "queue",
      },
    });
    if (result._tag === "Failure") return;
    setDraft("");
    props.onSent(messageId);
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
