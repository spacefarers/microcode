import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { BotMarkState } from "@t3tools/client-runtime/state/bot-mark";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, type ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { asShown, questionText } from "@t3tools/shared/fork/botHighlight";
import { isBoardRouter, openBotQuestion } from "@t3tools/shared/fork/threadBots";
import { T, useGT } from "gt-react";
import type * as DateTime from "effect/DateTime";
import { LocateIcon } from "lucide-react";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import ChatMarkdown from "../../components/ChatMarkdown";
import { Button } from "../../components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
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
import { useThreadActions } from "../../hooks/useThreadActions";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { BotHighlightLabel, botHighlightClass } from "../BotHighlight";
import { readProject } from "../../state/entities";
import { useEnvironmentThread } from "../../state/threads";
import { Anchor } from "./anchors";
import { type CommentHome, type SentComment, useAddressee, useSendComment } from "./boardBot";
import { answerSince, isAskedAt, isUnread, pinExchanges } from "./boardThread";
import { canvasDrag, CLICK_SLOP, followPointer, isHeld } from "./drag";
import { READABLE, type View } from "./frames";
import { needsPerson } from "./needs";
import { ThreadVisual } from "./ThreadVisual";

/**
 * A comment dropped with Space: on a section it keeps its offset as the section moves, on the canvas
 * it stays put. Its messages and replies live in one thread, that of the bot it was sent to or that
 * started it, wherever it is dragged.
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
  /** The card's component it sits on, which it follows; x and y serve while that one is gone. */
  at: Schema.optional(Anchor),
  messageIds: Schema.Array(Schema.String),
  /** Replies the person has seen. */
  seen: Schema.Number,
  /** The bot message that started it, when the bot did. */
  from: Schema.optional(Schema.String),
  resolved: Schema.optional(Schema.Boolean),
  /** When it was resolved, epoch ms, and how it opened, for the list it can be reopened from. */
  resolvedAt: Schema.optional(Schema.Number),
  about: Schema.optional(Schema.String),
  /** The person wants a bot's comment to stay, so it never resolves itself. */
  stay: Schema.optional(Schema.Boolean),
  /** The person closed a bot's comment, so it no longer opens on its own. */
  collapsed: Schema.optional(Schema.Boolean),
  /** The person put it here, so a bot's pin leaves the card's edge. */
  placed: Schema.optional(Schema.Boolean),
  /** Earlier threads of the conversation, before a reply followed it to the bot it was handed to. */
  before: Schema.optional(
    Schema.Array(
      Schema.Struct({
        /** The machine it is on, when not the comment's current one. */
        environmentId: Schema.optional(EnvironmentId),
        thread: ThreadId,
        messageIds: Schema.Array(Schema.String),
        /** When it was handed on, epoch ms; later answers belong to the next thread. */
        until: Schema.Number,
      }),
    ),
  ),
});
export type Pin = typeof Pin.Type;

/** The bot whose thread a comment is in, as the Board shows it. */
export interface PinBot {
  readonly name: string;
  readonly main: EnvironmentThreadShell;
  readonly mark: BotMarkState | null;
  readonly visitedAt: string | null | undefined;
}

/** A comment on screen, which the Board needs before it is saved. */
export interface ShownPin {
  readonly pin: Pin;
  readonly about: string;
  /** Has text the person has not read. */
  readonly unread: boolean;
}

export interface PinActions {
  /** The comment the person opened, which a press elsewhere closes. */
  readonly open: string | null;
  /** Opens the comment, or closes one that is `shown`. */
  readonly toggle: (pin: Pin, seen: number, shown: boolean) => void;
  readonly sent: (pin: Pin, sent: SentComment) => void;
  readonly close: (pin: Pin, seen: number) => void;
  readonly resolve: (pin: Pin, about: string) => void;
  /** Keeps a bot's comment from resolving itself, or lets it again. */
  readonly keep: (pin: Pin, stay: boolean) => void;
  readonly openThread: (thread: { environmentId: EnvironmentId; id: ThreadId }) => void;
  readonly view: () => View;
  /** Who its next message goes to. */
  readonly homeOf: (pin: Pin) => CommentHome;
  /** The open comment got taller, and what was put below it makes room. */
  readonly grew: (pin: string) => void;
  /** What brings a thread's section into view, if it has one. */
  readonly locate: (environmentId: EnvironmentId, thread: ThreadId) => (() => void) | undefined;
  /** The messages sent in other comments. */
  readonly sentElsewhere: (pin: Pin) => ReadonlySet<string>;
  readonly botOf: (home: CommentHome) => PinBot | undefined;
  /** Saves a comment a bot started, so a later reply cannot take it from under the person. */
  readonly touch: (pin: Pin) => void;
  readonly shown: React.RefObject<Map<string, ShownPin>>;
  /** Puts the pin wherever it was dropped: on the card there, or on the canvas. */
  readonly move: (pin: Pin, at: { x: number; y: number }) => void;
}

/** Drags a comment by a press on it; `onDrop` gets where its bubble, the comment's point, landed. */
function dragPin(
  event: ReactPointerEvent<HTMLElement>,
  view: () => View,
  onDrop: (at: { x: number; y: number }) => void,
) {
  const element = event.currentTarget;
  const travel = canvasDrag(event, view);
  followPointer(event, {
    threshold: CLICK_SLOP,
    onMove: (dx, dy) => {
      const by = travel(dx, dy);
      element.style.transform = `translate(${by.x}px, ${by.y}px)`;
    },
    onEnd: (moved) => {
      if (!moved) return;
      const swallow = (click: MouseEvent) => click.stopPropagation();
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, { capture: true }));
      const bubble = element.firstElementChild!.getBoundingClientRect();
      // Lets the drop find what is under the comment rather than the comment.
      element.style.pointerEvents = "none";
      onDrop({ x: bubble.left + bubble.width / 2, y: bubble.top + bubble.height / 2 });
      element.style.pointerEvents = "";
      element.style.transform = "";
    },
  });
}

const TICK_MS = 1000;
/** A comment about to resolve itself fades out over its last tick; the class is its transition. */
const FADE_CLASS = "transition-opacity duration-1000";
const TIMES_KEY = "microcode:board-comment-time:v1";
const TIMES_KEPT = 100;

/** How long the person has had each bot's comment in front of them, so a reload does not start over. */
const readTimes = () => {
  try {
    return new Map(
      JSON.parse(window.localStorage.getItem(TIMES_KEY) ?? "[]") as [string, number][],
    );
  } catch {
    return new Map<string, number>();
  }
};
const writeTime = (pinId: string, seen: number | null) => {
  const times = readTimes();
  times.delete(pinId);
  if (seen !== null) times.set(pinId, seen);
  try {
    window.localStorage.setItem(TIMES_KEY, JSON.stringify([...times].slice(-TIMES_KEPT)));
  } catch {
    // Without storage the time starts over after a reload.
  }
};

/** Whether the person can read `element` now: on screen, not covered, and not zoomed out too far. */
function isReadable(element: HTMLElement) {
  if (document.visibilityState !== "visible") return false;
  const box = element.getBoundingClientRect();
  if (box.width / element.offsetWidth < READABLE) return false;
  // The middle of what shows of it, as a long one may be taller than the window.
  const top = Math.max(box.top, 0);
  const bottom = Math.min(box.bottom, window.innerHeight);
  if (bottom <= top) return false;
  const front = document.elementFromPoint(box.left + box.width / 2, (top + bottom) / 2);
  return front !== null && element.contains(front);
}
const showsEnd = (element: HTMLElement) =>
  element.getBoundingClientRect().bottom <= window.innerHeight;

/**
 * Runs `onDone` once the person has had the comment in front of them, untouched, for `seconds`, its
 * end included.
 */
function useSelfResolve(
  box: React.RefObject<HTMLElement | null>,
  pinId: string,
  seconds: number | null,
  onDone: () => void,
) {
  const done = useEffectEvent(onDone);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- counts time on screen, which only the DOM and a clock know
  useEffect(() => {
    if (seconds === null) return;
    let seen = readTimes().get(pinId) ?? 0;
    let ended = false;
    const tick = () => {
      const element = box.current;
      if (!element) return;
      const busy =
        element.matches(":hover") || element.contains(document.activeElement) || hasDraft(pinId);
      if (busy || !isReadable(element)) {
        element.style.opacity = "";
        return;
      }
      if (showsEnd(element)) ended = true;
      seen += TICK_MS;
      if (ended && seen >= seconds * 1000) {
        writeTime(pinId, null);
        done();
        return;
      }
      writeTime(pinId, seen);
      element.style.opacity = ended && seen + TICK_MS >= seconds * 1000 ? "0" : "";
    };
    const timer = window.setInterval(tick, TICK_MS);
    return () => {
      window.clearInterval(timer);
      // Kept open mid-fade, it comes back.
      if (box.current) box.current.style.opacity = "";
    };
  }, [box, pinId, seconds]);
}

/** Unsent text of each comment, kept while its box is closed. */
const drafts = new Map<string, string>();
export const hasDraft = (pinId: string) => (drafts.get(pinId) ?? "").trim() !== "";
/** Sent messages waiting for their row, so the text can fly into it. */
const flights = new Map<string, object>();

/** A pin's marker and, while open, its conversation: every exchange, then a box to reply. */
export function PinView(props: {
  pin: Pin;
  actions: PinActions;
  selected?: boolean;
  /** Its point on the card or canvas; none for one in the card's column of new comments. */
  at?: { x: number; y: number };
}) {
  const gt = useGT();
  const { pin, actions } = props;
  const { environmentId, thread } = pin;
  const projection = Option.getOrUndefined(useEnvironmentThread(environmentId, thread).data);
  const exchanges = projection ? pinExchanges(projection, pin.messageIds, pin.from) : [];
  const answered = exchanges.filter((exchange) => exchange.done).length;
  const opened = actions.open === pin.id;
  // A bot's comment follows that bot wherever it was put, not the card it sits on.
  const bot = pin.from === undefined ? undefined : actions.botOf(pin);
  const question =
    pin.from !== undefined &&
    projection !== undefined &&
    bot !== undefined &&
    isAskedAt(projection, pin.from, openBotQuestion(bot.main));
  const unread =
    pin.from !== undefined &&
    projection !== undefined &&
    bot !== undefined &&
    isUnread(projection, pin.from, bot.visitedAt, actions.sentElsewhere(pin));
  // Its text shows until the person has read it, and for good while the bot waits on them.
  const open =
    opened ||
    (pin.from !== undefined && !pin.collapsed && (pin.stay === true || question || unread));
  // Once the Board bot hands a comment on, answers go to the bot that has it. Any other bot's links
  // are to its own work, and answers stay with the bot.
  const last = exchanges.at(-1);
  const routing = projection?.thread.group;
  const handedTo = isBoardRouter(routing) ? (last?.routes[0] ?? null) : null;
  const handed = Option.getOrUndefined(
    useEnvironmentThread(
      handedTo ? EnvironmentId.make(handedTo.environmentId ?? environmentId) : null,
      handedTo ? ThreadId.make(handedTo.id) : null,
    ).data,
  );
  const home: CommentHome = handedTo
    ? {
        environmentId: EnvironmentId.make(handedTo.environmentId ?? environmentId),
        projectId: pin.projectId,
        thread: ThreadId.make(handedTo.id),
      }
    : actions.homeOf(pin);
  const addressee = useAddressee(home);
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
  const first = exchanges[0];
  const about = (first?.text ?? asShown(first?.reply ?? "").body)
    .replace(/\s+/g, " ")
    .slice(0, 120);
  const box = useRef<HTMLDivElement>(null);
  const untouched = pin.from !== undefined && pin.messageIds.length === 0;
  // A request only the person can answer holds every comment of its bot.
  const waits = question || (bot?.mark?.kind === "status" && needsPerson(bot.mark));
  const stays = open && untouched && !waits ? (first?.stays ?? null) : null;
  useSelfResolve(box, pin.id, pin.stay ? null : stays, () => actions.resolve(pin, about));
  const grew = useEffectEvent(() => actions.grew(pin.id));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the size of the open comment, which its content decides
  useEffect(() => {
    if (open && box.current) return observeResize(box.current, () => grew());
  }, [open]);
  const { shown } = actions;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the Board what is on screen, which selecting and resolving act on before a bot's comment is saved
  useEffect(() => {
    const pins = shown.current;
    const waiting = pin.from === undefined ? !open && answered > pin.seen : open && unread;
    pins.set(pin.id, { pin, about, unread: waiting });
    return () => void pins.delete(pin.id);
  });
  const close = useEffectEvent(() => actions.close(pin, answered));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a press anywhere outside the open comment, or Escape, closes it
  useEffect(() => {
    if (!opened) return;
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
  }, [opened, pin.id]);
  return (
    <div
      data-board-pin={pin.id}
      className={cn(
        props.at ? "absolute" : "relative min-h-6",
        opened ? "z-30" : open ? "z-20 hover:z-30" : "z-10",
      )}
      style={props.at && { left: props.at.x, top: props.at.y }}
      onPointerDown={(event) => {
        // Held Space, the middle button and a finger on its text pan the canvas, as anywhere.
        if (event.button !== 0 || isHeld(event.currentTarget)) return;
        // The bubble, the header and the frame move the comment; the text and box keep the pointer.
        const target = event.target as Element;
        if (!target.closest("[data-pin-grip]") || target.closest("[data-pin-body]")) return;
        event.stopPropagation();
        dragPin(event, actions.view, (at) => actions.move(pin, at));
      }}
    >
      <button
        type="button"
        data-pin-grip
        aria-label={gt`Comment`}
        aria-expanded={open}
        className={cn(
          "absolute left-0 z-10 flex size-6 -translate-x-1/2 cursor-pointer items-center justify-center rounded-full rounded-bl-none border-2 border-background font-mono text-2xs text-primary-foreground shadow",
          props.at && "-translate-y-1/2",
          pin.from && !asking ? "bg-info" : "bg-primary",
          props.selected && "ring-2 ring-primary ring-offset-1 ring-offset-background",
        )}
        onClick={() => actions.toggle(pin, answered, open)}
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
          ref={box}
          data-pin-grip
          className={cn(
            "w-80 cursor-grab rounded-2xl border bg-popover p-2.5 text-sm shadow-md",
            FADE_CLASS,
            props.at ? "absolute -top-3 left-4" : "relative ms-4",
          )}
        >
          <div className="mb-1.5 flex gap-3 text-muted-foreground text-xs">
            <p className="min-w-0 flex-1 wrap-anywhere">
              {pin.from === undefined
                ? gt`To ${{ name: addressee.name }}`
                : gt`From ${{ name: addressee.name }}`}
            </p>
            {stays !== null ? (
              <button
                type="button"
                data-pin-body
                aria-pressed={pin.stay === true}
                className="shrink-0 cursor-pointer hover:text-foreground aria-pressed:text-primary"
                onClick={() => actions.keep(pin, !pin.stay)}
              >
                <T>Keep open</T>
              </button>
            ) : null}
          </div>
          <div data-pin-body className="cursor-auto">
            {(pin.before ?? []).map((leg, index) => (
              <EarlierLeg
                key={leg.thread}
                environmentId={leg.environmentId ?? environmentId}
                projectId={pin.projectId}
                leg={leg}
                locate={actions.locate}
                {...(index === 0 && pin.from ? { from: pin.from } : {})}
              />
            ))}
            <Exchanges
              exchanges={exchanges}
              markdown={markdown}
              locate={actions.locate}
              isRouted={isBoardRouter(routing)}
              current
            />
            {exchanges.some((exchange) => !exchange.done) ? (
              <p className="mb-1 flex items-center gap-1.5 text-muted-foreground text-xs">
                <Spinner className="size-3" />
                {!last?.queued
                  ? addressee.waits
                    ? gt`${{ name: addressee.name }} waits for your answer in its thread`
                    : gt`${{ name: addressee.name }} is replying…`
                  : addressee.waits
                    ? gt`${{ name: addressee.name }} gets this once you answer what it waits for`
                    : gt`${{ name: addressee.name }} gets this once it is done with what it is on`}
              </p>
            ) : null}
            <MessageBox
              pinId={pin.id}
              focused={opened}
              home={home}
              addressee={addressee}
              answers={question || asking}
              placeholder={exchanges.length === 0 ? gt`Comment…` : gt`Reply…`}
              quote={pin.quote ?? exchanges[0]?.text ?? exchanges[0]?.reply ?? null}
              onFocus={() => actions.touch(pin)}
              onSent={(sent) => actions.sent(pin, sent)}
            />
            {thread ? (
              <div className="mt-1.5 flex gap-3 text-muted-foreground text-xs">
                {exchanges.length > 0 ? (
                  <button
                    type="button"
                    className="cursor-pointer hover:text-foreground"
                    onClick={() => actions.openThread({ environmentId, id: thread })}
                  >
                    <T>Open in thread</T>
                  </button>
                ) : null}
                <button
                  type="button"
                  className="cursor-pointer hover:text-foreground"
                  onClick={() => actions.resolve(pin, about)}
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
  locate: PinActions["locate"];
  /** They are with the Board bot, which only hands on. */
  isRouted: boolean;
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
    const routed = exchange.routes.map((route) => (
      <RoutedAnswer
        key={`${route.environmentId}:${route.id}`}
        environmentId={EnvironmentId.make(route.environmentId ?? props.markdown.environmentId)}
        threadId={ThreadId.make(route.id)}
        since={exchange.sentAt}
        locate={props.locate}
        current={props.current === true && index === props.exchanges.length - 1}
        {...(props.until === undefined ? {} : { until: props.until })}
      />
    ));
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
            {routed}
            {props.isRouted && exchange.isAstray ? (
              <p className="mt-1.5 text-warning text-xs">
                <T>This was not handed to anyone. Reply to try again.</T>
              </p>
            ) : null}
          </div>
        ) : exchange.done && routed.length === 0 ? (
          <p className="text-muted-foreground text-xs">
            <T>Ended without a reply.</T>
          </p>
        ) : (
          routed
        )}
      </div>
    );
  });
}
/** The comment's conversation in a thread it has since left, read live like the current one. */
function EarlierLeg(props: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  leg: NonNullable<Pin["before"]>[number];
  locate: PinActions["locate"];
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
      locate={props.locate}
      isRouted={isBoardRouter(projection.thread.group)}
      until={leg.until}
    />
  );
}

/** Pixels of an answer shown at first, where the bot has a section to show its work in. */
const FOLDED = 220;
/** Shows the start of something long, and the rest when asked, so it does not push the canvas around. */
function Folded(props: {
  folds: boolean;
  /** What must be read of it all the same, such as the question it ends with. */
  still: ReactNode;
  children: ReactNode;
}) {
  const [isTall, setTall] = useState(false);
  const [isOpen, setOpen] = useState(false);
  // Folded before it is measured, so it is never as tall as all of it.
  const folded = props.folds && !isOpen;
  return (
    <>
      <div
        className={cn(folded && "overflow-hidden", folded && isTall && "mask-b-from-60%")}
        style={folded ? { maxHeight: FOLDED } : undefined}
      >
        <div
          ref={(element) =>
            element
              ? observeResize(element, () => setTall(element.offsetHeight > FOLDED))
              : undefined
          }
        >
          {props.children}
        </div>
      </div>
      {folded && isTall ? props.still : null}
      {props.folds && isTall ? (
        <button
          type="button"
          aria-expanded={isOpen}
          className="mt-1 cursor-pointer text-muted-foreground text-xs hover:text-foreground"
          onClick={() => setOpen(!isOpen)}
        >
          {isOpen ? <T>Show less</T> : <T>Show all</T>}
        </button>
      ) : null}
    </>
  );
}

/** Closes the loop: the answer of a thread the request went to, once it has one. */
function RoutedAnswer(props: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  since: DateTime.Utc;
  locate: PinActions["locate"];
  /** Its question still waits on the person here. */
  current: boolean;
  until?: number;
}) {
  const { environmentId, threadId } = props;
  const show = props.locate(environmentId, threadId);
  const projection = Option.getOrUndefined(useEnvironmentThread(environmentId, threadId).data);
  if (!projection) return null;
  const answer = answerSince(projection, props.since, props.until);
  const markdown = {
    cwd: undefined,
    environmentId,
    threadRef: scopeThreadRef(environmentId, threadId),
  };
  const highlight = {
    mark: answer?.question && props.current ? ("asking" as const) : null,
    text: answer?.body ?? "",
  };
  return (
    <div
      className={cn("mt-1.5 border-s-2 border-info/60 ps-2", highlight.mark && "border-primary")}
    >
      <p className="mb-0.5 text-muted-foreground text-xs wrap-anywhere">
        {show ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className="inline-flex cursor-pointer items-center gap-1 text-left hover:text-foreground"
                  onClick={show}
                />
              }
            >
              {projection.thread.title}
              <LocateIcon className="size-3 shrink-0" />
            </TooltipTrigger>
            <TooltipPopup>
              <T>Locate on canvas</T>
            </TooltipPopup>
          </Tooltip>
        ) : (
          projection.thread.title
        )}
      </p>
      <Folded
        folds={show !== undefined}
        still={
          answer?.question ? <ChatMarkdown text={questionText(answer.body)} {...markdown} /> : null
        }
      >
        <ThreadVisual environmentId={environmentId} threadId={threadId} since={props.since} />
        <BotHighlightLabel shown={highlight} />
        {answer === null ? null : <ChatMarkdown text={answer.body} {...markdown} />}
      </Folded>
      {answer === null ? (
        <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
          <Spinner className="size-3" />
          <T>Working on it…</T>
        </p>
      ) : null}
    </div>
  );
}

/** The chat composer's surface and send button, sized for a comment, and its send motion. */
function MessageBox(props: {
  pinId: string;
  /** Takes the keyboard as it opens; a comment that opened by itself never does. */
  focused: boolean;
  home: CommentHome;
  addressee: ReturnType<typeof useAddressee>;
  answers: boolean;
  placeholder: string;
  quote: string | null;
  onFocus: () => void;
  onSent: (sent: SentComment) => void;
}) {
  const gt = useGT();
  const sendComment = useSendComment();
  const { unsettleThread } = useThreadActions();
  const { trouble, archived } = props.addressee;
  const [draft, setDraft] = useState(() => drafts.get(props.pinId) ?? "");
  const surface = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const write = (text: string) => {
    drafts.set(props.pinId, text);
    setDraft(text);
  };
  const send = async () => {
    if (draft.trim() === "" || trouble !== null) return;
    const flight = {};
    if (field.current) markMessageForEntrance(flight, surface.current, textStart(field.current));
    const sent = await sendComment(props.home, props.quote, draft, props.answers);
    if (!sent) return;
    flights.set(sent.messageId, flight);
    drafts.delete(props.pinId);
    setDraft("");
    props.onSent(sent);
  };
  return (
    <>
      {trouble === null ? null : (
        <p className="mb-1.5 flex items-center gap-2 text-warning text-xs">
          <span className="flex-1 wrap-anywhere">{trouble}</span>
          {archived ? (
            <Button size="xs" variant="outline" onClick={() => void unsettleThread(archived)}>
              <T>Unarchive</T>
            </Button>
          ) : null}
        </p>
      )}
      <ComposerSurface.Shell>
        <div ref={surface} className={composerMainSurfaceClassName()}>
          <div className="flex items-end gap-2 rounded-2xl p-1.5 ps-3">
            <textarea
              ref={(element) => {
                field.current = element;
                // Plain autoFocus would scroll the canvas to bring the box into view.
                if (element && props.focused && document.activeElement !== element)
                  element.focus({ preventScroll: true });
              }}
              rows={1}
              className="field-sizing-content max-h-40 min-h-8 flex-1 resize-none self-center bg-transparent py-1.5 text-sm outline-none placeholder:text-placeholder"
              value={draft}
              placeholder={props.placeholder}
              onFocus={props.onFocus}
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
              disabled={draft.trim() === "" || trouble !== null}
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
    </>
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
