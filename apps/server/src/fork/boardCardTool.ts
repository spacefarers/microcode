import {
  BOARD_CARD_WIDTH,
  BOARD_FEED_LIMITS,
  BOARD_PIECE_DEFAULT_NAME,
  BoardCardInput,
  BoardFeedInput,
  BoardFeedResult,
  BoardCardResult,
  type BoardPiece,
  type BoardPieceError,
  BoardPieceRequest,
  BoardPieceResultInput,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import {
  PIECE_LOOK_PATH,
  PIECE_LOOK_SETTLED,
  pieceHeard,
  pieceLookPage,
} from "@t3tools/shared/fork/piecePage";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import { PAGE_REACH_ORIGIN } from "../htmlRender/headlessChrome.ts";
import * as HtmlRender from "../htmlRender/HtmlRender.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as BoardFeeds from "./boardFeeds.ts";
import * as BoardPieces from "./boardPieces.ts";
import * as PieceRequests from "./pieceRequests.ts";

/** How much of what a piece loaded a list shows; asking for one piece shows all of it. */
const PREVIEW_CHARS = 600;
const LOOK_TIMEOUT = "30 seconds";

export const BoardCardTool = Tool.make("board_card", {
  description: [
    "Put code on your card on the Board, in named pieces you add, change or remove one at a time. What you leave out stays.",
    "`code` is one TSX module that exports a React component as default, drawn in a sandboxed page as tall as its content. It imports only from react and from board, below; beside those components, write any HTML, SVG, canvas and CSS yourself. It never holds a shell command: what needs a shell, ssh or a stream is a feed, written with board_feed.",
    "`useFeed(name)` hears one of the feeds you list in `feeds` and gives `{ history, times, latest, status, error }`: `history` is all its recent values, oldest first, each already parsed when your script printed JSON, so draw from it and collect nothing yourself. It is empty and `latest` undefined until the first value.",
    "`useLive(name, load, { every })` gives `{ data, at, error }` and keeps data fresh: `load` is an async function, run every `every` seconds while the user has the Board open, with no model turn. The last data is kept and there at once the next time; `data` is undefined until the first. Return only what you draw, and let `load` throw when it cannot get the data, never a stand-in such as 0: the card then says so.",
    "In `load`, or on a click, `await fetch(url)` reaches the web hosts you list in `sites`, signed in to nothing, and `await callTool(tool, input)` runs one of the tools you list in `tools`, as you: Microcode's own that only read, such as t3_thread_list, or a connected server's, as server/tool, while you are awake and for about two minutes after. It gives the tool's result and throws when it fails. One that changes something asks the user, so call it from a click. Anything not listed is refused.",
    "`useSaved(key, initial)` is a useState that is kept, such as ticked boxes: it outlives reloads and shows on every device.",
    'Components, from board: `<Stat label value unit />`, `<Progress label value max tone />`, `<Chart label values type="line|bar" min max height />` of numbers, or of rows such as `{ a: 1, b: 2 }` for several lines in one, `<Table rows columns />` (a row\'s url links it), `<StatusList items />` of `{ label, tone, detail, url }`; tones: ok, busy, warn, bad, off.',
    'Example, with `sites` `["api.github.com"]` and `feeds` `["queue"]`: `import { Chart, Stat, useFeed, useLive } from "board"; export default function Card() { const queue = useFeed("queue"); const stars = useLive("stars", async () => { const r = await fetch("https://api.github.com/repos/vitejs/vite"); if (!r.ok) throw new Error("GitHub answered " + r.status); return (await r.json()).stargazers_count; }, { every: 300 }); return <><Stat label="Stars" value={stars.data} /><Chart label="Waiting" values={queue.history.map((value) => value.waiting)} /></>; }`.',
    "Colors are theme variables: --foreground, --muted-foreground (quiet text), --muted (quiet fill), --border, --primary, --success, --warning, --destructive, --chart-1 to --chart-5. Leave the page background alone.",
    "The piece runs once now, and you get back what it loaded, any mistakes, and a picture: look at it, and fix what is missing or hard to read before you say it is done.",
    "With only `name`: that piece's code, data and picture. With nothing: everything on your card, and any error.",
  ].join(" "),
  parameters: BoardCardInput,
  success: BoardCardResult,
  failure: OrchestratorMcpFailure,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    BoardPieces.BoardPieceService,
    PieceRequests.PieceRequests,
    BoardFeeds.BoardFeedService,
    HtmlRender.HtmlRender,
  ],
})
  .annotate(Tool.Title, "Update its Board card")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true)
  // Deferred, a bot asked for something live reaches for a one-off page instead.
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.onlyForBoardCards);

const BoardFeedTool = Tool.make("board_feed", {
  description: [
    "Give the code on your card a source its page cannot be: a script of yours that prints values, run by the server on your machine, in your folder, as you, with your ssh and logins. The card hears it by name with useFeed and can neither start nor change it.",
    "`script` prints one value per line, JSON or text, for as long as it runs, and is started again when it ends. Stream: open one connection and let the far side print again and again, with a tool's own repeat option or a loop there, as in `ssh host 'while :; do cmd; sleep 5; done'`, never a loop here that connects each time. Of several devices, print all in one line each time.",
    "It has no terminal, so a login that would ask for a password fails instead: use what works without one. Over ssh add `-o BatchMode=yes -o ServerAliveInterval=15`, so a dead connection is noticed.",
    "One process serves every card and device. It starts when someone looks and stops a minute after the last one leaves; `keep` runs it all the time, for its history.",
    "When it cannot get a value it must fail or stay silent, never print a stand-in such as 0. Leave its errors alone: they come back to you, and the card shows them. Have it read credentials where they are stored, and never print them. You need full access.",
    "You get back the first values it printed, or its error. Then list it in `feeds` of a piece with board_card. With only `name`: that feed, its script and newest values. With nothing: all your feeds.",
  ].join(" "),
  parameters: BoardFeedInput,
  success: BoardFeedResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    BoardFeeds.BoardFeedService,
  ],
})
  .annotate(Tool.Title, "Update a feed of its Board card")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.onlyForBoardCards);

export const BoardCardToolkit = Toolkit.make(BoardCardTool);
export const BoardFeedToolkit = Toolkit.make(BoardFeedTool);

/** Said where a bot is tempted to print something, anything, so the card looks right. */
const NO_VALUES =
  "No values came. Find out why by running the script yourself, errors showing, and fix that. If it can't work, leave it failing and tell the user: the card says so too. Never print a made-up value instead.";
/** An empty list or object, as a script prints when what it reads from failed. */
const isBlank = (value: unknown) =>
  value === null || (typeof value === "object" && Object.keys(value).length === 0);
const SPREAD_OUT =
  "One JSON value is spread over several lines, and each line became a value of its own. Print each value on one line, as `jq -c` does.";
/** How many of a feed's newest values its bot is shown. */
const RECENT = 8;
function feedShown(
  { feed, state, samples, errors }: BoardFeeds.FeedView,
  whole: boolean,
): BoardFeedResult["feeds"][number] {
  const isSpreadOut = samples.some(
    ({ value }) => typeof value === "string" && /^\s*[{}[\]],?\s*$/.test(value),
  );
  const note =
    state.leftOut === "long"
      ? `Values over ${BOARD_FEED_LIMITS.lineBytes} bytes were left out. Print only what the card draws, or split it.`
      : state.leftOut === "fast"
        ? "Values come faster than a card can show, so some were left out. Print less often."
        : isSpreadOut
          ? SPREAD_OUT
          : samples.every(({ value }) => isBlank(value)) && state.status !== "paused"
            ? NO_VALUES
            : undefined;
  return {
    name: feed.name,
    status: state.status,
    ...(state.error === null ? {} : { error: state.error }),
    ...(errors === "" || state.error !== null ? {} : { errors }),
    ...(feed.everyMinutes === null ? {} : { everyMinutes: feed.everyMinutes }),
    ...(feed.keep ? { keep: true } : {}),
    recent: samples.slice(-RECENT).map(({ value }) => preview(value)),
    ...(note === undefined ? {} : { note }),
    ...(whole ? { script: feed.script } : {}),
  };
}

/** The start of long data in its own shape: cut text would pass for data that still has to be parsed. */
function preview(data: unknown): unknown {
  if (encodeAnswer(data).length <= PREVIEW_CHARS) return data;
  const shorten = (value: unknown, depth: number): unknown => {
    if (typeof value === "string")
      return value.length <= 80 ? value : `${value.slice(0, 80)}… (${value.length} characters)`;
    if (value === null || typeof value !== "object") return value;
    const all = Object.entries(value);
    const most = depth === 0 ? 8 : 4;
    const kept =
      depth > 3
        ? []
        : all.slice(0, most).map(([key, entry]) => [key, shorten(entry, depth + 1)] as const);
    const more = `… ${all.length - kept.length} more`;
    if (Array.isArray(value))
      return [...kept.map(([, entry]) => entry), ...(all.length > kept.length ? [more] : [])];
    return { ...Object.fromEntries(kept), ...(all.length > kept.length ? { "…": more } : {}) };
  };
  return shorten(data, 0);
}

function shown(piece: BoardPiece, whole: boolean): BoardCardResult["pieces"][number] {
  const live = Object.entries(piece.results);
  return {
    name: piece.name,
    status: piece.paused ? "paused" : "shown",
    ...(piece.sites.length === 0 ? {} : { sites: piece.sites }),
    ...(piece.tools.length === 0 ? {} : { tools: piece.tools }),
    ...(piece.feeds.length === 0 ? {} : { feeds: piece.feeds }),
    ...(live.length === 0
      ? {}
      : {
          live: live.map(([name, { data, checkedAt, error, everySeconds }]) => ({
            name,
            every: everySeconds,
            ...(checkedAt === null ? {} : { checkedAt }),
            ...(error === null ? {} : { error }),
            data: whole ? data : preview(data),
          })),
        }),
    ...(piece.state === null ? {} : { saved: piece.state }),
    ...(whole ? { code: piece.code } : {}),
  };
}

const decodeAsked = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ request: BoardPieceRequest }),
      Schema.Struct({
        loaded: BoardPieceResultInput.mapFields(Struct.pick(["live", "everySeconds", "outcome"])),
      }),
    ]),
  ),
);
const encodeAnswer = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/**
 * Runs the piece where only its bot sees it, with the same checks as on the Board, and pictures it.
 * What it loads is kept, so the card has data before anyone opens it.
 */
const look = Effect.fn("BoardCardTool.look")(
  function* (piece: BoardPiece) {
    if (piece.paused) return { unseen: "The user paused this piece, so it was not run." };
    const htmlRender = yield* HtmlRender.HtmlRender;
    const requests = yield* PieceRequests.PieceRequests;
    const card = yield* BoardPieces.BoardPieceService;
    const feeds = yield* BoardFeeds.BoardFeedService;
    const { threadId, name, writtenAt } = piece;
    const views = yield* Effect.forEach(
      piece.feeds,
      (feed) => feeds.peek({ threadId, name: feed }),
      { concurrency: "unbounded" },
    );
    const heard = views.map(({ feed: { name: feed }, state, samples }) =>
      pieceHeard(feed, { whole: true, state, samples, kept: samples.length }),
    );
    const silent = views.flatMap(({ feed, state, samples }) =>
      samples.length > 0
        ? []
        : [`The feed "${feed.name}" has printed nothing (${state.error ?? state.status}).`],
    );
    const page = { threadId, name, writtenAt };
    const answer = (body: string) =>
      Option.match(decodeAsked(body), {
        onNone: () => Effect.succeed({ error: "The page sent something odd." }),
        onSome: (asked) =>
          ("request" in asked
            ? requests
                .request({ ...page, request: asked.request })
                .pipe(
                  Effect.map((given) =>
                    given.kind === "confirm"
                      ? { error: `${given.what} needs the user's click.` }
                      : { answer: given },
                  ),
                )
            : card.loaded({ ...page, ...asked.loaded }).pipe(Effect.as({}))
          ).pipe(Effect.catch((error) => Effect.succeed({ error: error.message }))),
      }).pipe(Effect.map(encodeAnswer));
    const { png, width, capturedHeight, consoleMessages } = yield* htmlRender.preview({
      html: pieceLookPage(piece, heard, PAGE_REACH_ORIGIN),
      threadId,
      width: BOARD_CARD_WIDTH,
      localImages: false,
      sealed: { path: PIECE_LOOK_PATH, answer, settled: PIECE_LOOK_SETTLED },
    });
    const mistakes = [
      ...silent,
      ...consoleMessages.flatMap(({ level, text }) => (level === "error" ? [text] : [])),
    ];
    return {
      ...(mistakes.length === 0 ? {} : { mistakes }),
      screenshot: { mimeType: "image/png" as const, data: png, width, height: capturedHeight },
    };
  },
  Effect.timeout(LOOK_TIMEOUT),
  Effect.catch((cause) => Effect.succeed({ unseen: `No picture: ${cause.message}` })),
);

const failure = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const toFailure = Effect.mapError((error: BoardPieceError) => failure(error.message));

export const layer = McpToolAccess.toLayer(BoardCardToolkit, {
  board_card: McpToolAccess.actsAsCaller(({ name: given, remove, ...input }) =>
    Effect.gen(function* () {
      const reads = !remove && Object.values(input).every((value) => value === undefined);
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "board_card");
      if (scope.boardCard !== true) return yield* failure("Only a bot has a card on the Board.");
      const card = yield* BoardPieces.BoardPieceService;
      const { threadId } = thread;
      if (given === undefined && reads) {
        const all = yield* card.list(threadId).pipe(toFailure);
        const lines = yield* card.lines(threadId).pipe(toFailure);
        return {
          pieces: all.map((piece) => shown(piece, false)),
          ...(lines.length === 0
            ? {}
            : { lines: Object.fromEntries(lines.map(({ key, value }) => [key, value])) }),
        };
      }
      const name = given ?? BOARD_PIECE_DEFAULT_NAME;
      if (reads) {
        const all = yield* card.list(threadId).pipe(toFailure);
        const piece = all.find((candidate) => candidate.name === name);
        if (piece === undefined) return yield* failure(`There is no piece "${name}".`);
        const seen = yield* look(piece);
        return { pieces: [shown(yield* card.get(piece).pipe(toFailure), true)], ...seen };
      }
      if (remove === true) {
        yield* card.control({ threadId, name, action: "remove" }).pipe(toFailure);
        return { pieces: [{ name, status: "removed" as const }] };
      }
      const missing = yield* (yield* PieceRequests.PieceRequests).missingTool(
        threadId,
        input.tools ?? [],
      );
      if (missing !== null) return yield* failure(missing);
      const feeds = yield* (yield* BoardFeeds.BoardFeedService).list(threadId).pipe(toFailure);
      const unknown = input.feeds?.find((name) => !feeds.some(({ feed }) => feed.name === name));
      if (unknown !== undefined)
        return yield* failure(`There is no feed "${unknown}". Write it with board_feed first.`);
      const piece = yield* card.write(threadId, { name, ...input }).pipe(toFailure);
      const seen = yield* look(piece);
      return { pieces: [shown(yield* card.get(piece).pipe(toFailure), false)], ...seen };
    }),
  ),
});

export const layerFeed = McpToolAccess.toLayer(BoardFeedToolkit, {
  board_feed: McpToolAccess.actsAsCaller(({ name, remove, ...input }) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "board_feed");
      if (scope.boardCard !== true) return yield* failure("Only a bot has a card on the Board.");
      const feeds = yield* BoardFeeds.BoardFeedService;
      const { threadId } = thread;
      const reads = !remove && Object.values(input).every((value) => value === undefined);
      if (name === undefined) {
        if (!reads) return yield* failure("Pass the feed's `name`.");
        const all = yield* feeds.list(threadId).pipe(toFailure);
        return { feeds: all.map((view) => feedShown(view, false)) };
      }
      if (remove === true) {
        yield* feeds.control({ threadId, name, action: "remove" }).pipe(toFailure);
        return { feeds: [{ name, status: "removed" as const }] };
      }
      const view = yield* (
        reads ? feeds.peek({ threadId, name }) : feeds.write(threadId, { name, ...input })
      ).pipe(toFailure);
      return { feeds: [feedShown(view, reads)] };
    }),
  ),
});
