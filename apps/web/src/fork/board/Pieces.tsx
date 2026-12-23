import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { type BoardFeedView, newBoardSamples } from "@t3tools/client-runtime/state/board-feeds";
import { BOARD_PIECE_LIMITS, type BoardPiece, type EnvironmentId } from "@t3tools/contracts";
import {
  pieceAnswer,
  pieceHeard,
  type PieceMessage,
  pieceNews,
  piecePage,
} from "@t3tools/shared/fork/piecePage";
import { pieceRuntime } from "@t3tools/shared/fork/pieceRuntime";
import { HTML_RENDER_MIN_HEIGHT, htmlRenderHeightFollower } from "@t3tools/shared/htmlRender";
import { T, useGT, useMessages } from "gt-react";
import { AsyncResult, Atom } from "effect/reactivity";
import { EllipsisIcon } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { HtmlRenderDocument } from "../../components/files/BrowserDocumentFrame";
import { Button } from "../../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { pieceProps } from "./anchors";
import { useSendComment } from "./boardBot";
import { FeedControls, FeedLink, isFeedDown, useFeedLine } from "./Feeds";
import { useBoardFrame } from "./ThreadVisual";
import { usePieceRequests } from "./usePieceRequests";

const NONE: ReadonlyMap<string, BoardPiece> = new Map();
const UNSEEN = Atom.make(AsyncResult.initial<ReadonlyMap<string, BoardPiece>, never>());
/** This many missed runs in a row and the data is called old. */
const STALE_RUNS = 3;

const onVisibility = (changed: () => void) => {
  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
};
const isVisible = () => document.visibilityState === "visible";

/** Each machine's pieces as last seen, so a window that comes back shows them while it catches up. */
const lastSeen = new Map<EnvironmentId, ReadonlyMap<string, BoardPiece>>();

/**
 * The pieces of the bot's card, oldest first. A hidden window lets go of them, and their pages load
 * nothing until it is back.
 */
export function useBotPieces(main: EnvironmentThreadShell): readonly BoardPiece[] {
  const { environmentId } = main;
  const visible = useSyncExternalStore(onVisibility, isVisible);
  const live = useAtomValue(
    visible ? serverEnvironment.boardPiecesLive({ environmentId, input: {} }) : UNSEEN,
  );
  const pieces = AsyncResult.isSuccess(live) ? live.value : (lastSeen.get(environmentId) ?? NONE);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers them past the subscription, which ends with the window's visibility
  useEffect(() => {
    lastSeen.set(environmentId, pieces);
  }, [environmentId, pieces]);
  return [...pieces.values()]
    .filter((piece) => piece.threadId === main.id)
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Tells a piece's page from the one a rewrite replaced. */
export const piecePageId = ({ threadId, name, code }: BoardPiece) => `${threadId}:${name}:${code}`;

/** Pages report their height as they load; the last one keeps a card from jumping when it returns. */
const heights = new Map<string, number>();
const FIRST_HEIGHT = 60;

/**
 * Passes on what the code saves, one save at a time and only the last of a burst. The server counts
 * a piece's saves, so what it holds is known to be newer than the page's own once it has them all.
 */
function useSaves(
  { threadId, name, saves, writtenAt }: BoardPiece,
  environmentId: EnvironmentId,
  onSave: (saved: boolean) => void,
) {
  const save = useAtomCommand(serverEnvironment.saveBoardPiece, {
    label: "save a card's state",
    reportFailure: false,
  });
  const next = useRef<{ state: unknown } | null>(null);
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
        input: { threadId, name, writtenAt, state: value.state },
      });
      if (AsyncResult.isSuccess(result)) last = result.value;
      onSave(AsyncResult.isSuccess(result));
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
    keep: (value: unknown, count: number) => {
      heard.current = count;
      next.current = { state: value };
      setReached(null);
      void flush();
    },
    /** A page that loads again starts counting again. */
    restart: () => {
      heard.current = 0;
    },
  };
}

/** One piece: the bot's code in its page, what it asks for, and how current its data is. */
export function PieceView(props: {
  piece: BoardPiece;
  main: EnvironmentThreadShell;
  onOverflow: (pixels: number, page: string) => void;
}) {
  const { piece, main } = props;
  const { results, state, paused } = piece;
  const id = `${piece.threadId}:${piece.name}`;
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(() => heights.get(id) ?? FIRST_HEIGHT);
  const [follow] = useState(htmlRenderHeightFollower);
  const [mistake, setMistake] = useState<string | null>(null);
  const [unsaved, setUnsaved] = useState(false);
  const { settled, saving, heard, keep, restart } = useSaves(piece, main.environmentId, (kept) =>
    setUnsaved(!kept),
  );
  const [refresh, setRefresh] = useState(0);
  const request = usePieceRequests(piece, main, frame);
  const [feeds, setFeeds] = useState<ReadonlyMap<string, BoardFeedView>>(new Map());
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
      case "error":
        return setMistake(message.message);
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
  useBoardFrame(frame, {
    overflow: (pixels) => props.onOverflow(pixels, piecePageId(piece)),
    height: (reported, now) => {
      const followed = follow(reported, now);
      // A single number is shorter than any published page.
      const next =
        followed === HTML_RENDER_MIN_HEIGHT && reported < followed ? Math.ceil(reported) : followed;
      heights.set(id, next);
      setHeight(next);
    },
    piece: receive,
  });
  // Only the piece can be in the frame: the page around it lets it go nowhere else.
  const tell = () =>
    post(
      pieceNews(results, settled && !saving.current ? { state, count: heard.current } : null, {
        paused,
        refresh,
      }),
    );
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
  const visible = useSyncExternalStore(onVisibility, isVisible);
  const heardFeeds = piece.feeds.flatMap((name) => {
    const view = feeds.get(name);
    return view ? [{ name, view }] : [];
  });
  const failing =
    Object.values(results).some(({ error }) => error !== null) ||
    heardFeeds.some(({ view }) => isFeedDown(view.state));
  return (
    <div className="group/piece" {...pieceProps(piece.name)}>
      {visible
        ? piece.feeds.map((name) => (
            <FeedLink
              key={name}
              piece={piece}
              main={main}
              name={name}
              last={feeds.get(name)}
              onView={(view) => {
                setFeeds((known) => new Map(known).set(name, view));
                tellFeed(name, view);
              }}
            />
          ))
        : null}
      <div
        // The page brings its own 8px gutter, so its content lines up with the card's text.
        className={cn("relative -mx-2", failing && "opacity-60")}
        style={{ height }}
      >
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
            tell();
            told.current.clear();
            for (const [name, view] of feeds) tellFeed(name, view);
          }}
        />
      </div>
      <PieceLine
        piece={piece}
        main={main}
        mistake={mistake}
        unsaved={unsaved}
        feeds={heardFeeds}
        onRefresh={() => setRefresh(refresh + 1)}
      />
    </div>
  );
}

/** How current the piece's data is, from its real runs, and what the person can do about it. */
function PieceLine(props: {
  piece: BoardPiece;
  main: EnvironmentThreadShell;
  /** What went wrong in its code, if anything did. */
  mistake: string | null;
  /** Whether the last thing it wanted to keep could not be saved. */
  unsaved: boolean;
  feeds: ReadonlyArray<{ readonly name: string; readonly view: BoardFeedView }>;
  onRefresh: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { piece, main, mistake, unsaved, feeds } = props;
  const { environmentId } = main;
  const { name, threadId, paused, sites, tools, results } = piece;
  const now = Date.parse(`${useNowMinute()}Z`);
  const control = useAtomCommand(serverEnvironment.controlBoardPiece, {
    label: "change a card",
  });
  const sendComment = useSendComment();
  const feedLine = useFeedLine();
  const act = (action: "pause" | "resume" | "remove") =>
    void control({ environmentId, input: { threadId, name, action } });
  const runs = Object.entries(results).map(([live, result]) => ({ live, ...result }));
  const reaches = [...sites, ...tools];
  const errors = [
    ...runs.flatMap((run) => (run.error ? [`${run.live}: ${run.error}`] : [])),
    ...(mistake === null ? [] : [mistake]),
  ];
  const down = feeds.some(({ view }) => isFeedDown(view.state));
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
  const status =
    runs.length === 0
      ? null
      : paused
        ? age === null
          ? gt`Paused`
          : gt`Paused · data from ${{ age }}`
        : runs.some((run) => run.error)
          ? age === null
            ? gt`Not updating`
            : gt`Not updating · data from ${{ age }}`
          : late
            ? gt`Old data, from ${{ age: age ?? "" }}`
            : gt`Updated ${{ age: age ?? "" }}`;
  return (
    <div className="flex items-center gap-2 text-2xs text-muted-foreground">
      <p
        className={cn(
          "min-w-0 flex-1 wrap-anywhere",
          (errors.length > 0 || down) && "text-warning",
        )}
      >
        {[
          pieceRuntime(piece.library) === undefined ? gt`Update the app to see this` : null,
          mistake === null ? null : gt`Its code has a mistake`,
          unsaved ? gt`Your last change was not saved` : null,
          status,
          ...(paused && runs.length === 0 && feeds.length === 0 ? [gt`Paused`] : []),
          // One feed needs no name; several do.
          ...feeds.map((feed) =>
            feeds.length === 1 ? feedLine(feed.view) : `${feed.name}: ${feedLine(feed.view)}`,
          ),
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <div className="opacity-0 transition-opacity focus-within:opacity-100 group-hover/piece:opacity-100 has-aria-expanded:opacity-100 pointer-coarse:opacity-100">
        <Popover>
          <PopoverTrigger
            render={<Button size="icon-xs" variant="ghost" aria-label={gt`About ${{ name }}`} />}
          >
            <EllipsisIcon className="size-3.5" />
          </PopoverTrigger>
          <PopoverPopup side="bottom" align="end" width="lg" padding="compact">
            <div className="flex flex-col gap-2 text-sm">
              <p className="font-medium wrap-anywhere">{name}</p>
              <p className="text-muted-foreground text-xs">
                {reaches.length === 0 ? (
                  piece.feeds.length > 0 ? null : (
                    <T>It reaches nothing outside this card.</T>
                  )
                ) : (
                  <T>While a Board is open, its code may reach only these:</T>
                )}
              </p>
              {reaches.length === 0 ? null : (
                <ul className="flex flex-wrap gap-1.5 font-mono text-xs">
                  {reaches.map((reach) => (
                    <li key={reach} className="rounded-md bg-muted px-1.5 py-0.5 wrap-anywhere">
                      {reach}
                    </li>
                  ))}
                </ul>
              )}
              {runs.map(({ live, everySeconds }) => (
                <p key={live} className="text-muted-foreground text-xs">
                  {gt`${{ live }}, every ${{ seconds: everySeconds }} seconds`}
                </p>
              ))}
              {feeds.map(({ name: feed, view }) =>
                view.feed === null ? null : (
                  <FeedControls key={feed} feed={view.feed} view={view} main={main} />
                ),
              )}
              {errors.map((error) => (
                <p key={error} className="text-warning text-xs whitespace-pre-wrap wrap-anywhere">
                  {error}
                </p>
              ))}
              <div className="flex flex-wrap gap-2">
                {errors.length > 0 || down ? (
                  <Button
                    size="xs"
                    onClick={() =>
                      void sendComment(
                        { environmentId, projectId: main.projectId, thread: threadId },
                        // The errors stay out: they can quote outside text, and this is sent as the person.
                        `"${name}" on your card is failing. Read that piece and fix the cause. If its data is really gone, say so and ask me; don't show a made-up value instead.`,
                      )
                    }
                  >
                    <T>Ask the bot to fix it</T>
                  </Button>
                ) : null}
                {runs.length === 0 && piece.feeds.length === 0 ? null : (
                  <>
                    {paused || runs.length === 0 ? null : (
                      <Button size="xs" variant="outline" onClick={props.onRefresh}>
                        <T>Run now</T>
                      </Button>
                    )}
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => act(paused ? "resume" : "pause")}
                    >
                      {paused ? <T>Resume</T> : <T>Pause</T>}
                    </Button>
                  </>
                )}
                <Button size="xs" variant="outline" onClick={() => act("remove")}>
                  <T>Remove</T>
                </Button>
              </div>
            </div>
          </PopoverPopup>
        </Popover>
      </div>
    </div>
  );
}
