import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { type BoardFeedView, newBoardSamples } from "@t3tools/client-runtime/state/board-feeds";
import {
  BOARD_PIECE_LIMITS,
  BOARD_PIECE_WIDTH,
  type BoardPiece,
  type EnvironmentId,
} from "@t3tools/contracts";
import {
  pieceAnswer,
  pieceBot,
  pieceHeard,
  type PieceMessage,
  pieceNews,
  piecePage,
} from "@t3tools/shared/fork/piecePage";
import type { PieceBot } from "@t3tools/shared/fork/pieceBot";
import { canRun } from "@t3tools/shared/fork/pieceRuntime";
import {
  HTML_RENDER_MAX_FIT_HEIGHT,
  HTML_RENDER_MIN_HEIGHT,
  htmlRenderHeightFollower,
} from "@t3tools/shared/htmlRender";
import type { Frame, Size } from "@t3tools/shared/fork/sectionLayout";
import { T, useGT, useMessages } from "gt-react";
import { AsyncResult, Atom } from "effect/reactivity";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { HtmlRenderDocument } from "../../components/files/BrowserDocumentFrame";
import { Button } from "../../components/ui/button";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { pieceProps } from "./anchors";
import { useSendComment } from "./boardBot";
import { FeedControls, FeedLink, isFeedDown, isFeedOld, useFeedLine } from "./Feeds";
import { useBoardFrame } from "./ThreadVisual";
import { isPressedIn, usePieceRequests } from "./usePieceRequests";

const NONE: ReadonlyMap<string, BoardPiece> = new Map();
const UNSEEN = Atom.make(AsyncResult.initial<ReadonlyMap<string, BoardPiece>, never>());
/** This many missed runs in a row and the data is called old. */
const STALE_RUNS = 3;

const onVisibility = (changed: () => void) => {
  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
};
const never = () => () => {};
const isVisible = () => document.visibilityState === "visible";

/** Each machine's pieces as last seen, so a window that comes back shows them while it catches up. */
const lastSeen = new Map<EnvironmentId, ReadonlyMap<string, BoardPiece>>();

/**
 * The pieces of the bot's section, oldest first, or null until they are known. A hidden window lets
 * go of them, and their pages load nothing until it is back.
 */
export function useBotPieces(main: EnvironmentThreadShell): readonly BoardPiece[] | null {
  const { environmentId } = main;
  const visible = useSyncExternalStore(onVisibility, isVisible);
  const live = useAtomValue(
    visible ? serverEnvironment.boardPiecesLive({ environmentId, input: {} }) : UNSEEN,
  );
  // Read at every render: what was seen last changes with no news of its own.
  const known = useSyncExternalStore(never, () => lastSeen.get(environmentId));
  // A machine that has none to give, such as one without this feature, counts as having answered.
  const isKnown = AsyncResult.isSuccess(live) || AsyncResult.isFailure(live) || known !== undefined;
  const pieces = AsyncResult.isSuccess(live) ? live.value : (known ?? NONE);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers them past the subscription, which ends with the window's visibility
  useEffect(() => {
    if (isKnown) lastSeen.set(environmentId, pieces);
  }, [environmentId, pieces, isKnown]);
  if (!isKnown) return null;
  return [...pieces.values()]
    .filter((piece) => piece.threadId === main.id)
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Tells a piece's page from the one a rewrite replaced. */
export const piecePageId = ({ threadId, name, code }: BoardPiece) => `${threadId}:${name}:${code}`;

/** The size each page last had, and the width it was given, so a section opens again laid out as it was. */
const knownSizes = new Map<string, Size & { readonly given: number | null }>();
/** The height each piece last had, for the page that rewritten code gets until it is drawn. */
const lastHeights = new Map<string, number>();
const slotOf = ({ threadId, name }: BoardPiece) => `${threadId}:${name}`;
const FIRST_HEIGHT = 60;
export const pieceSize = (piece: BoardPiece): Size => {
  const known = knownSizes.get(piecePageId(piece));
  return {
    w: known?.given === piece.width ? known.w : (piece.width ?? BOARD_PIECE_WIDTH),
    h: known?.h ?? lastHeights.get(slotOf(piece)) ?? FIRST_HEIGHT,
  };
};
/** How often in a row a page may ask for more width: one as wide as its frame and a bit never stops. */
const WIDENINGS = 6;
/** One that asks only because it got wider does so at once. */
const QUIET_MS = 1500;
const widened = new Map<string, { readonly times: number; readonly at: number }>();
/** The width for a page that is `pixels` wider than its frame of `width`, or null to leave it. */
export function widerPage(id: string, width: number, pixels: number): number | null {
  const now = performance.now();
  const last = widened.get(id);
  const times = last && now - last.at < QUIET_MS ? last.times : 0;
  const wider = Math.min(BOARD_PIECE_LIMITS.maxWidth, Math.ceil(width + pixels));
  if (times >= WIDENINGS || wider <= width) return null;
  widened.set(id, { times: times + 1, at: now });
  return wider;
}
/** How long a page has to say its height once it is drawn, when it did so before and says no more. */
const DRAWN_MS = 300;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What the app knows of how a piece does, beyond what the server keeps. */
export interface PieceCondition {
  /** What went wrong in its code, if anything did. */
  readonly mistake: string | null;
  /** Why the last thing it wanted to keep could not be saved, if so. */
  readonly unsaved: string | null;
  /** The loads on show, or null until its page says. */
  readonly lives: ReadonlySet<string> | null;
  readonly feeds: ReadonlyMap<string, BoardFeedView>;
  /** Another number has it load everything again. */
  readonly refresh: number;
}
export const FINE: PieceCondition = {
  mistake: null,
  unsaved: null,
  lives: null,
  feeds: new Map(),
  refresh: 0,
};

/**
 * Passes on what the code saves, one save at a time and only the last of a burst. The server counts
 * a piece's saves, so what it holds is known to be newer than the page's own once it has them all.
 */
function useSaves(
  { threadId, saves }: BoardPiece,
  environmentId: EnvironmentId,
  /** Why it could not be saved, or null when it was. */
  onSave: (refused: string | null) => void,
) {
  const save = useAtomCommand(serverEnvironment.saveBoardPiece, {
    label: "save a card's state",
    reportFailure: false,
  });
  const next = useRef<Readonly<Record<string, unknown>> | null>(null);
  const saving = useRef(false);
  /** The page's saves so far. */
  const heard = useRef(0);
  /** The count the server gave its last save; null while one is under way. */
  const [reached, setReached] = useState<number | null>(0);
  const flush = async () => {
    if (saving.current) return;
    saving.current = true;
    let last = 0;
    while (next.current !== null) {
      const value = next.current;
      next.current = null;
      const result = await save({
        environmentId,
        input: { threadId, state: value },
      });
      if (AsyncResult.isSuccess(result)) last = result.value;
      onSave(AsyncResult.isSuccess(result) ? null : messageOf(squashAtomCommandFailure(result)));
      await new Promise((resolve) => setTimeout(resolve, BOARD_PIECE_LIMITS.saveEveryMs));
    }
    saving.current = false;
    setReached(last);
  };
  return {
    /** Whether what the server holds is newer than anything the page saved. */
    settled: reached !== null && saves >= reached,
    saving,
    heard,
    keep: (value: Readonly<Record<string, unknown>>, count: number) => {
      heard.current = count;
      next.current = { ...next.current, ...value };
      setReached(null);
      void flush();
    },
    /** A page that loads again starts counting again. */
    restart: () => {
      heard.current = 0;
    },
  };
}

/** One piece: the bot's code in its page, and what it asks for. The app draws nothing on it. */
export function PieceView(props: {
  piece: BoardPiece;
  main: EnvironmentThreadShell;
  bot: PieceBot;
  /** Its place in the section. */
  frame: Frame;
  condition: PieceCondition;
  onCondition: (change: (condition: PieceCondition) => PieceCondition) => void;
  onSize: (size: Size) => void;
  /** The elements comments sit on. */
  watch: readonly string[];
  onMoved: () => void;
  onOpenThread: (threadId: string) => void;
}) {
  const { piece, main, condition, onCondition, frame: box } = props;
  const { results, state, paused } = piece;
  const { refresh, feeds } = condition;
  const id = piecePageId(piece);
  const frame = useRef<HTMLIFrameElement>(null);
  const [follow] = useState(htmlRenderHeightFollower);
  const { settled, saving, heard, keep, restart } = useSaves(piece, main.environmentId, (unsaved) =>
    onCondition((known) => ({ ...known, unsaved })),
  );
  const request = usePieceRequests(piece, main, frame);
  /** What the page was told last of each feed. */
  const told = useRef(new Map<string, BoardFeedView>());
  const keepResult = useAtomCommand(serverEnvironment.keepBoardResult, {
    label: "keep a card's data",
    reportFailure: false,
  });
  const post = (message: unknown) => frame.current?.contentWindow?.postMessage(message, "*");
  const receive = (message: PieceMessage) => {
    switch (message.type) {
      case "save":
        return keep(message.state, message.count);
      case "drawn": {
        drawn.current = true;
        // What it said before may still be so, and then it does not say it again.
        window.setTimeout(() => {
          if (said.current !== null) setHeight(...said.current);
        }, DRAWN_MS);
        return;
      }
      case "error":
        return onCondition((known) => ({ ...known, mistake: message.message }));
      case "lives":
        return onCondition((known) => ({ ...known, lives: message.names }));
      case "open":
        return isPressedIn(frame.current) ? props.onOpenThread(message.threadId) : undefined;
      case "loaded":
        return void keepResult({
          environmentId: main.environmentId,
          input: {
            threadId: piece.threadId,
            name: piece.name,
            writtenAt: piece.writtenAt,
            ...message.loaded,
          },
        });
      case "request":
        return void request(message.request).then((outcome) =>
          post(pieceAnswer(message.id, outcome)),
        );
    }
  };
  const tellFeed = (name: string, view: BoardFeedView) => {
    const fresh = newBoardSamples(told.current.get(name), view);
    told.current.set(name, view);
    post(
      pieceHeard(name, {
        whole: fresh === null,
        state: view.state,
        samples: fresh ?? view.samples,
        kept: view.samples.length,
      }),
    );
  };
  const resize = (change: Partial<Size>) => {
    const size = { ...pieceSize(piece), ...change };
    knownSizes.set(id, { ...size, given: piece.width });
    lastHeights.set(slotOf(piece), size.h);
    props.onSize(size);
  };
  /** Whether the component is on show; until then its page is as tall as nothing. */
  const drawn = useRef(false);
  const said = useRef<[height: number, now: number] | null>(null);
  const setHeight = (reported: number, now: number) => {
    said.current = null;
    // One that keeps going up and down is held at its tallest, which it may still outgrow.
    const followed = follow(reported, now);
    const h =
      reported < HTML_RENDER_MIN_HEIGHT
        ? reported
        : Math.max(followed, Math.min(reported, HTML_RENDER_MAX_FIT_HEIGHT));
    resize({ h: Math.ceil(h) });
  };
  useBoardFrame(frame, {
    watch: props.watch,
    onMoved: props.onMoved,
    overflow: (pixels) => {
      const w = widerPage(id, pieceSize(piece).w, pixels);
      if (w !== null) resize({ w });
    },
    height: (reported, now) => {
      if (drawn.current) setHeight(reported, now);
      else said.current = [reported, now];
    },
    piece: receive,
  });
  // Only the piece can be in the frame: the page around it lets it go nowhere else.
  const news = () =>
    pieceNews(results, settled && !saving.current ? { state, count: heard.current } : null, {
      paused,
      refresh,
    });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands what changed to the sandboxed page, which updates in place
  useEffect(() => {
    frame.current?.contentWindow?.postMessage(
      pieceNews(results, settled && !saving.current ? { state, count: heard.current } : null, {
        paused,
        refresh,
      }),
      "*",
    );
  }, [results, state, settled, saving, heard, paused, refresh]);
  const bot = JSON.stringify(props.bot);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands what the app knows of the bot to the sandboxed page
  useEffect(() => {
    frame.current?.contentWindow?.postMessage(pieceBot(JSON.parse(bot)), "*");
  }, [bot]);
  const visible = useSyncExternalStore(onVisibility, isVisible);
  const isOld =
    onShow(piece, condition).some(({ error }) => error !== null) ||
    piece.feeds.some((name) => {
      const view = feeds.get(name);
      return view !== undefined && isFeedDown(view.state);
    });
  return (
    <div
      className={cn("absolute", piece.backdrop ? null : "z-[1]", isOld && "opacity-60")}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
      {...pieceProps(piece.name)}
    >
      {visible
        ? piece.feeds.map((name) => (
            <FeedLink
              key={name}
              piece={piece}
              main={main}
              name={name}
              last={feeds.get(name)}
              onView={(view) => {
                onCondition((known) => ({
                  ...known,
                  feeds: new Map(known.feeds).set(name, view),
                }));
                tellFeed(name, view);
              }}
            />
          ))
        : null}
      <HtmlRenderDocument
        src=""
        srcDoc={piecePage(piece)}
        title={piece.name}
        threadRef={undefined}
        frameRef={frame}
        className="block size-full"
        containScroll
        eager
        onPageLoad={() => {
          restart();
          drawn.current = false;
          // It starts without a mistake, and says so only when it makes one.
          onCondition((known) => ({ ...known, mistake: null, lives: null }));
          post(pieceBot(props.bot));
          post(news());
          told.current.clear();
          for (const [name, view] of feeds) tellFeed(name, view);
        }}
      />
    </div>
  );
}

/** What it loaded last, of what it still shows: another tab of it may have loaded other things. */
const onShow = ({ results }: BoardPiece, { lives }: PieceCondition) =>
  Object.entries(results).flatMap(([live, result]) =>
    lives === null || lives.has(live) ? [{ live, ...result }] : [],
  );

/** What there is to say about a piece: what is wrong with it, and how current its data is. */
export function usePieceNotes() {
  const gt = useGT();
  const messages = useMessages();
  const now = Date.parse(`${useNowMinute()}Z`);
  const feedLine = useFeedLine();
  return (piece: BoardPiece, condition: PieceCondition) => {
    const { mistake, unsaved, feeds } = condition;
    const { paused } = piece;
    const runs = onShow(piece, condition);
    const heard = piece.feeds.flatMap((name) => {
      const view = feeds.get(name);
      return view ? [{ name, view }] : [];
    });
    const errors = [
      ...runs.flatMap((run) => (run.error ? [`${run.live}: ${run.error}`] : [])),
      ...(mistake === null ? [] : [mistake]),
      ...(unsaved === null ? [] : [unsaved]),
    ];
    // The oldest data on the piece is the honest answer for all of it.
    const oldest = runs
      .flatMap(({ checkedAt }) => (checkedAt ? [checkedAt] : []))
      .toSorted((a, b) => Date.parse(a) - Date.parse(b))[0];
    const age = oldest === undefined ? null : formatRelativeTimeLabel(oldest, undefined, messages);
    const late = runs.some(
      ({ checkedAt, everySeconds }) =>
        checkedAt &&
        now - Date.parse(checkedAt) >
          (everySeconds * STALE_RUNS + BOARD_PIECE_LIMITS.timeoutSeconds) * 1000,
    );
    // One feed needs no name; several do.
    const feedText = ({ name, view }: (typeof heard)[number]) =>
      heard.length === 1 ? feedLine(view) : `${name}: ${feedLine(view)}`;
    const isBad = errors.length > 0 || heard.some(({ view }) => isFeedDown(view.state));
    /** What the person should know without asking. */
    const trouble = [
      !canRun(piece) ? gt`Update the app to see this` : null,
      mistake === null ? null : gt`Its code has a mistake`,
      unsaved !== null ? gt`Your last change was not saved` : null,
      paused
        ? gt`Paused`
        : runs.some((run) => run.error)
          ? age === null
            ? gt`Not updating`
            : gt`Not updating · data from ${{ age }}`
          : late
            ? gt`Old data, from ${{ age: age ?? "" }}`
            : null,
      ...heard.filter(({ view }) => !paused && isFeedOld(view.state)).map(feedText),
    ].filter((text) => text !== null);
    const fine = [
      paused || age === null || trouble.length > 0 ? null : gt`Updated ${{ age }}`,
      ...heard.filter(({ view }) => paused || !isFeedOld(view.state)).map(feedText),
    ].filter((text) => text !== null);
    return { runs, heard, errors, isBad, trouble, fine };
  };
}

/** What a piece may reach and how it does, and what the person can do about it. */
export function PieceControls(props: {
  piece: BoardPiece;
  main: EnvironmentThreadShell;
  condition: PieceCondition;
  onCondition: (change: (condition: PieceCondition) => PieceCondition) => void;
}) {
  const gt = useGT();
  const { piece, main, condition } = props;
  const { environmentId } = main;
  const { name, threadId, paused, sites, tools } = piece;
  const { runs, heard, errors, isBad, trouble, fine } = usePieceNotes()(piece, condition);
  const control = useAtomCommand(serverEnvironment.controlBoardPiece, {
    label: "change a card",
  });
  const sendComment = useSendComment();
  const act = (action: "pause" | "resume" | "remove") =>
    void control({ environmentId, input: { threadId, name, action } });
  const reaches = [...sites, ...tools];
  return (
    <section className="flex flex-col gap-2 text-sm">
      <p className="wrap-anywhere">
        <span className="font-medium">{name}</span>{" "}
        <span className={cn("text-xs", isBad ? "text-warning" : "text-muted-foreground")}>
          {[...trouble, ...fine].join(" · ")}
        </span>
      </p>
      {reaches.length === 0 ? null : (
        <>
          <p className="text-muted-foreground text-xs">
            <T>While a Board is open, its code may reach only these:</T>
          </p>
          <ul className="flex flex-wrap gap-1.5 font-mono text-xs">
            {reaches.map((reach) => (
              <li key={reach} className="rounded-md bg-muted px-1.5 py-0.5 wrap-anywhere">
                {reach}
              </li>
            ))}
          </ul>
        </>
      )}
      {runs.map(({ live, everySeconds }) => (
        <p key={live} className="text-muted-foreground text-xs">
          {gt`${{ live }}, every ${{ seconds: everySeconds }} seconds`}
        </p>
      ))}
      {heard.map(({ name: feed, view }) =>
        view.feed === null ? (
          <p key={feed} className="text-warning text-xs wrap-anywhere">
            {feed}: {view.state.error}
          </p>
        ) : (
          <FeedControls key={feed} feed={view.feed} view={view} main={main} idle={paused} />
        ),
      )}
      {errors.map((error) => (
        <p key={error} className="text-warning text-xs whitespace-pre-wrap wrap-anywhere">
          {error}
        </p>
      ))}
      <div className="flex flex-wrap gap-2">
        {isBad ? (
          <Button
            size="xs"
            onClick={() =>
              void sendComment(
                { environmentId, projectId: main.projectId, thread: threadId },
                null,
                // The errors stay out: they can quote outside text, and this is sent as the person.
                `"${name}" in your section of the Board is failing. Read that piece and fix the cause. If its data is really gone, say so and ask me; don't show a made-up value instead.`,
              )
            }
          >
            <T>Ask the bot to fix it</T>
          </Button>
        ) : null}
        {paused || runs.length === 0 ? null : (
          <Button
            size="xs"
            variant="outline"
            onClick={() => props.onCondition((known) => ({ ...known, refresh: known.refresh + 1 }))}
          >
            <T>Run now</T>
          </Button>
        )}
        {paused || runs.length > 0 || piece.feeds.length > 0 ? (
          <Button size="xs" variant="outline" onClick={() => act(paused ? "resume" : "pause")}>
            {paused ? <T>Resume</T> : <T>Pause</T>}
          </Button>
        ) : null}
        <Button size="xs" variant="outline" onClick={() => act("remove")}>
          <T>Remove</T>
        </Button>
      </div>
    </section>
  );
}
