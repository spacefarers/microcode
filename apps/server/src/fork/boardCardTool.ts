import {
  BOARD_FEED_LIMITS,
  BOARD_PIECE_LIMITS as LIMITS,
  BOARD_PIECE_WIDTH,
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
  type ThreadId,
} from "@t3tools/contracts";
import {
  pieceBot,
  pieceHeard,
  pieceNews,
  SECTION_LOOK_PATH,
  SECTION_LOOK_SETTLED,
  sectionLookPage,
} from "@t3tools/shared/fork/piecePage";
import { layoutSection } from "@t3tools/shared/fork/sectionLayout";
import { defaultPiece } from "@t3tools/shared/fork/pieceRuntime";
import * as DateTime from "effect/DateTime";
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

export const BoardCardTool = Tool.make("board_section", {
  description: [
    "Your section of the Board, a canvas the user moves around on. What is in it, how it is laid out, how big it is and what is behind it are up to you: one picture, a dashboard, things spread out, a diagram, plain text. The app adds only your name above it.",
    "It is made of named pieces you add, change, move or remove one at a time. What you leave out stays.",
    "`code` is one TSX module that exports a React component as default, on a page of its own without margin or background, as tall as its content and as wide as `width` or its content. Pieces never cover each other. It imports only from react and from board, below, of which nothing is required: write any HTML, SVG, canvas and CSS you like. It never holds a shell command: what needs a shell, ssh or a stream is a feed, written with board_feed.",
    "`useFeed(name)` hears one of the feeds you list in `feeds` and gives `{ history, times, latest, status, error }`: `history` is all its recent values, oldest first, each already parsed when your script printed JSON, so draw from it and collect nothing yourself. It is empty and `latest` undefined until the first value.",
    "`useLive(name, load, { every })` gives `{ data, at, error }` and keeps data fresh: `load` is an async function, run every `every` seconds while the user has the Board open, with no model turn. The last data is kept and there at once the next time; `data` is undefined until the first. Return only what you draw, and let `load` throw when it cannot get the data, never a stand-in such as 0: the app then says so.",
    `In \`load\`, or on a click, \`await fetch(url)\` reaches the web hosts you list in \`sites\`, signed in to nothing, and \`await callTool(tool, input)\` runs one of the tools you list in \`tools\`, as you: Microcode's own that only read, such as t3_thread_list, or a connected server's, as server/tool, while you are awake and for about two minutes after. It gives the tool's result and throws when it fails. One that changes something asks the user, so call it from a click. Anything not listed is refused, and so is more than ${LIMITS.perMinute} requests a minute from one piece.`,
    `\`useSaved(key, initial)\` is a useState that is kept, such as ticked boxes and notes: it outlives reloads and new code, shows on every device, and is the same in every piece of yours that uses the key, up to ${LIMITS.stateBytes / 1000} KB in all. Read what is \`saved\` before you rewrite, and keep its keys: a change after which nothing reads what the user entered is refused. \`useBot()\` gives what the app knows of you: \`{ name, status, label, answer, steps: [{ text, status }], threads: [{ id, title, status, label, startedAt, activeAt }] }\`, where a status is working, waiting (on the user), failed or done and its label says so in the user's language, and \`openThread(id)\` opens one on a click.`,
    'Ready-made, from board: `<Stat label value unit />`, `<Progress label value max tone />`, `<Chart label values type="line|bar" min max height />` of numbers, or of rows such as `{ a: 1, b: 2 }` for several lines in one, `<Table rows columns />` (a row\'s url links it), `<StatusList items />` of `{ label, tone, detail, url }`, `<Markdown text />`; tones: ok, busy, warn, bad, off.',
    "The user's comments sit on elements, and follow them when you rearrange things, by their `id`, or by their React `key` in a list. So give what they may point at one that stays the same; you get its name with the comment.",
    'Example, with `sites` `["api.github.com"]` and `feeds` `["queue"]`: `import { Chart, useFeed, useLive } from "board"; export default function Section() { const queue = useFeed("queue"); const stars = useLive("stars", async () => { const r = await fetch("https://api.github.com/repos/vitejs/vite"); if (!r.ok) throw new Error("GitHub answered " + r.status); return (await r.json()).stargazers_count; }, { every: 300 }); return <div id="stars">{stars.data} stars<Chart values={queue.history.map((value) => value.waiting)} /></div>; }`.',
    "The user's theme is in CSS variables: --background, --foreground, --muted-foreground (quiet text), --muted (quiet fill), --border, --primary, --success, --warning, --destructive, --chart-1 to --chart-6.",
    "Your section runs once now, and you get back what it loaded, any mistakes, and a picture of all of it: look at it, and fix what is missing or hard to read before you say it is done.",
    "With only `name`: that piece's code and data. With nothing: all your pieces, and any error.",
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
  .annotate(Tool.Title, "Update its section of the Board")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true)
  // Deferred, a bot asked for something live reaches for a one-off page instead.
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.onlyForBoardCards);

const BoardFeedTool = Tool.make("board_feed", {
  description: [
    "Give the code in your section of the Board a source its page cannot be: a script of yours that prints values, run by the server on your machine, in your folder, as you, with your ssh and logins. The code hears it by name with useFeed and can neither start nor change it.",
    "`script` prints one value per line, JSON or text, for as long as it runs, and is started again when it ends. Stream: open one connection and let the far side print again and again, with a tool's own repeat option or a loop there, as in `ssh host 'while :; do cmd; sleep 5; done'`, never a loop here that connects each time. Of several devices, print all in one line each time.",
    "It has no terminal, so a login that would ask for a password fails instead: use what works without one. Over ssh add `-o BatchMode=yes -o ServerAliveInterval=15`, so a dead connection is noticed.",
    "One process serves every piece and device. It starts when someone looks and stops a minute after the last one leaves; `keep` runs it all the time, for its history.",
    "When it cannot get a value it must fail or stay silent, never print a stand-in such as 0. Leave its errors alone: they come back to you, and your section shows them. Have it read credentials where they are stored, and never print them. You need full access.",
    "You get back the first values it printed, or its error. Then list it in `feeds` of a piece with board_section. With only `name`: that feed, its script and newest values. With nothing: all your feeds.",
  ].join(" "),
  parameters: BoardFeedInput,
  success: BoardFeedResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    BoardFeeds.BoardFeedService,
    BoardPieces.BoardPieceService,
  ],
})
  .annotate(Tool.Title, "Update a feed of its Board section")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.onlyForBoardCards);

export const BoardCardToolkit = Toolkit.make(BoardCardTool);
export const BoardFeedToolkit = Toolkit.make(BoardFeedTool);

/** Said where a bot is tempted to print something, anything, so its section looks right. */
const NO_VALUES =
  "It printed no value. Find out why by running the script yourself, errors showing, and fix that. If it can't work, leave it failing and tell the user: the app says so too. Never print a made-up value instead.";
const NOTHING_YET =
  "It is running and has printed nothing yet. That is fine for something that prints when there is news; otherwise see what the script waits for.";
const BLANK =
  "Its values are empty. Check that this is the truth and not a command that failed unseen.";
/** States in which what it printed before is not what goes on now. */
const DOWN: ReadonlySet<string> = new Set(["reconnecting", "blocked"]);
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
  const last = samples.at(-1);
  const isRunning = !DOWN.has(state.status) && state.status !== "paused";
  const note =
    state.leftOut === "long"
      ? `Values over ${BOARD_FEED_LIMITS.lineBytes} bytes were left out. Print only what is drawn, or split it.`
      : state.leftOut === "fast"
        ? "Values come faster than can be shown, so some were left out. Print less often."
        : isSpreadOut
          ? SPREAD_OUT
          : state.status === "paused"
            ? undefined
            : last === undefined
              ? isRunning && errors === ""
                ? NOTHING_YET
                : NO_VALUES
              : samples.every(({ value }) => isBlank(value))
                ? BLANK
                : undefined;
  return {
    name: feed.name,
    status: state.status,
    ...(state.error === null ? {} : { error: state.error }),
    ...(errors === "" || state.error !== null ? {} : { errors }),
    ...(feed.everyMinutes === null ? {} : { everyMinutes: feed.everyMinutes }),
    ...(feed.keep ? { keep: true } : {}),
    recent: samples.slice(-RECENT).map(({ value }) => preview(value)),
    ...(last === undefined ? {} : { newest: DateTime.formatIso(DateTime.makeUnsafe(last.at)) }),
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
    ...piece.at,
    ...(piece.width === null ? {} : { width: piece.width }),
    ...(piece.backdrop ? { backdrop: true } : {}),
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
    ...(whole ? { code: piece.code } : {}),
  };
}

const decodeAsked = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ name: Schema.String, request: BoardPieceRequest }),
      Schema.Struct({
        name: Schema.String,
        loaded: BoardPieceResultInput.mapFields(Struct.pick(["live", "everySeconds", "outcome"])),
      }),
    ]),
  ),
);
const UNNAMED =
  "No element of it has an `id` or a `key`, so the user's comments sit on the piece as a whole and lose their place when you rearrange it. Give what they may point at an `id` that stays the same.";
const UNKEPT =
  "The user can enter something here, and it is gone when the page loads again: useState forgets. Keep it with useSaved.";
/** What a bot would only learn from the user missing it later. */
const slipsIn = (code: string) => [
  ...(/\b(?:id|key)\s*=/.test(code) ? [] : [UNNAMED]),
  ...(/<(?:input|textarea|select)\b|contentEditable|role="checkbox"/.test(code) &&
  !/\buseSaved\b/.test(code)
    ? [UNKEPT]
    : []),
];
const noted = (notes: readonly string[]) => (notes.length === 0 ? {} : { note: notes.join(" ") });
const UNWRITTEN =
  "You have written nothing yet, so your section shows this. It goes once you add a piece, and you may take its code as a start.";
const encodeAnswer = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/**
 * Runs the bot's whole section where only the bot sees it, with the same checks as on the Board, and
 * pictures it. What it loads is kept, so there is data before anyone opens the Board.
 */
const look = Effect.fn("BoardCardTool.look")(
  function* (threadId: ThreadId) {
    const htmlRender = yield* HtmlRender.HtmlRender;
    const requests = yield* PieceRequests.PieceRequests;
    const section = yield* BoardPieces.BoardPieceService;
    const feeds = yield* BoardFeeds.BoardFeedService;
    const written = yield* section.list(threadId);
    const pieces = written.length > 0 ? written : [defaultPiece(threadId)];
    const bot = yield* section.bot(threadId);
    const views = new Map(
      yield* Effect.forEach(
        new Set(pieces.flatMap((piece) => (piece.paused ? [] : piece.feeds))),
        (name) =>
          feeds.peek({ threadId, name }).pipe(
            Effect.option,
            Effect.map((view) => [name, Option.getOrUndefined(view)] as const),
          ),
        { concurrency: "unbounded" },
      ),
    );
    const troubles = pieces.flatMap((piece) => [
      ...(piece.paused ? [`${piece.name}: the user paused it, so it was not run.`] : []),
      ...piece.feeds.flatMap((name) => {
        if (piece.paused) return [];
        const view = views.get(name);
        if (view === undefined) return [`${piece.name}: there is no feed "${name}" now.`];
        const { state, samples } = view;
        if (samples.length > 0 && !DOWN.has(state.status)) return [];
        const old = samples.length === 0 ? "" : " What is drawn of it is old.";
        return [
          `${piece.name}: the feed "${name}" is ${state.status}${state.error === null ? "" : ` (${state.error})`}.${old}`,
        ];
      }),
    ]);
    const answer = (body: string) =>
      Option.match(decodeAsked(body), {
        onNone: () => Effect.succeed({ error: "The page sent something odd." }),
        onSome: (asked) => {
          const piece = pieces.find(({ name }) => name === asked.name);
          if (piece === undefined) return Effect.succeed({ error: "There is no such piece." });
          const page = { threadId, name: piece.name, writtenAt: piece.writtenAt };
          return (
            "request" in asked
              ? requests
                  .request({ ...page, request: asked.request })
                  .pipe(
                    Effect.map((given) =>
                      given.kind === "confirm"
                        ? { error: `${given.what} needs the user's click.` }
                        : { answer: given },
                    ),
                  )
              : section.loaded({ ...page, ...asked.loaded }).pipe(Effect.as({}))
          ).pipe(Effect.catch((error) => Effect.succeed({ error: error.message })));
        },
      }).pipe(Effect.map(encodeAnswer));
    const { png, width, contentHeight, capturedHeight, consoleMessages } =
      yield* htmlRender.preview({
        html: sectionLookPage(
          pieces.map((piece) => ({
            piece,
            messages: [
              pieceBot(bot),
              pieceNews(
                piece.results,
                { state: piece.state, count: 0 },
                { paused: piece.paused, refresh: 0 },
              ),
              ...piece.feeds.flatMap((name) => {
                const view = views.get(name);
                if (view === undefined) return [];
                const { state, samples } = view;
                return [pieceHeard(name, { whole: true, state, samples, kept: samples.length })];
              }),
            ],
          })),
          PAGE_REACH_ORIGIN,
        ),
        threadId,
        width: layoutSection(pieces, (name) => ({
          w: pieces.find((piece) => piece.name === name)?.width ?? BOARD_PIECE_WIDTH,
          h: 1,
        })).size.w,
        localImages: false,
        sealed: { path: SECTION_LOOK_PATH, answer, settled: SECTION_LOOK_SETTLED },
      });
    const isCut = contentHeight > capturedHeight;
    const mistakes = [
      ...(isCut
        ? [`The picture shows only the top ${capturedHeight} of ${contentHeight} pixels.`]
        : []),
      ...troubles,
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

/** The section as the user has it: what they entered, and how it looks. */
const sectionNow = Effect.fn("BoardCardTool.sectionNow")(function* (threadId: ThreadId) {
  const saved = yield* (yield* BoardPieces.BoardPieceService).saved(threadId);
  return {
    ...(Object.keys(saved).length === 0 ? {} : { saved: preview(saved) }),
    ...(yield* look(threadId)),
  };
});

const failure = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const toFailure = Effect.mapError((error: BoardPieceError) => failure(error.message));

const NOT_A_BOT = "Only a bot has a section of the Board.";

export const layer = McpToolAccess.toLayer(BoardCardToolkit, {
  board_section: McpToolAccess.actsAsCaller(({ name: given, remove, ...input }) =>
    Effect.gen(function* () {
      const reads = !remove && Object.values(input).every((value) => value === undefined);
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "board_section");
      if (scope.boardCard !== true) return yield* failure(NOT_A_BOT);
      const section = yield* BoardPieces.BoardPieceService;
      const { threadId } = thread;
      const name = given ?? BOARD_PIECE_DEFAULT_NAME;
      if (reads) {
        const written = yield* section.list(threadId).pipe(toFailure);
        const all = written.length > 0 ? written : [defaultPiece(threadId)];
        if (given === undefined)
          return {
            pieces: all.map((piece) => shown(piece, false)),
            ...(written.length > 0 ? {} : { note: UNWRITTEN }),
            ...(yield* sectionNow(threadId)),
          };
        const piece = all.find((candidate) => candidate.name === name);
        if (piece === undefined) return yield* failure(`There is no piece "${name}".`);
        const seen = yield* sectionNow(threadId);
        const now = (yield* section.list(threadId).pipe(toFailure)).find(
          (candidate) => candidate.name === name,
        );
        return { pieces: [shown(now ?? piece, true)], ...seen };
      }
      if (remove === true) {
        yield* section.remove(threadId, { name, forget: input.forget }).pipe(toFailure);
        return { pieces: [{ name, status: "removed" as const }], ...(yield* sectionNow(threadId)) };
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
      const piece = yield* section.write(threadId, { name, ...input }).pipe(toFailure);
      const seen = yield* sectionNow(threadId);
      return {
        pieces: [shown(yield* section.get(piece).pipe(toFailure), false)],
        ...noted(input.code === undefined ? [] : slipsIn(piece.code)),
        ...seen,
      };
    }),
  ),
});

export const layerFeed = McpToolAccess.toLayer(BoardFeedToolkit, {
  board_feed: McpToolAccess.actsAsCaller(({ name, remove, ...input }) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "board_feed");
      if (scope.boardCard !== true) return yield* failure(NOT_A_BOT);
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
        const pieces = yield* (yield* BoardPieces.BoardPieceService).list(threadId).pipe(toFailure);
        const left = pieces.filter((piece) => piece.feeds.includes(name));
        const note = `Still listed by: ${left.map((piece) => piece.name).join(", ")}. Change those pieces too.`;
        return {
          feeds: [{ name, status: "removed" as const, ...(left.length > 0 ? { note } : {}) }],
        };
      }
      const view = yield* (
        reads ? feeds.peek({ threadId, name }) : feeds.write(threadId, { name, ...input })
      ).pipe(toFailure);
      return { feeds: [feedShown(view, reads)] };
    }),
  ),
});
