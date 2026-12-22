import {
  BOARD_CARD_WIDTH,
  BOARD_PIECE_DEFAULT_NAME,
  BoardCardInput,
  BoardCardResult,
  type BoardPiece,
  type BoardPieceError,
  BoardPieceRequest,
  BoardPieceResultInput,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import { PIECE_HELPER_GUIDE } from "@t3tools/shared/fork/pieceHelpers";
import { PIECE_LOOK_PATH, PIECE_LOOK_SETTLED, pieceLookPage } from "@t3tools/shared/fork/piecePage";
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
import * as BoardPieces from "./boardPieces.ts";
import * as PieceRequests from "./pieceRequests.ts";

/** How much of what a piece loaded a list shows; asking for one piece shows all of it. */
const PREVIEW_CHARS = 600;
const LOOK_TIMEOUT = "30 seconds";

export const BoardCardTool = Tool.make("board_card", {
  description: [
    "Put code on your card on the Board, in named pieces you add, change or remove one at a time. What you leave out stays.",
    "`code` is plain HTML and JavaScript for a sandboxed page as tall as its content. All of it is JavaScript, its data too: there is no shell.",
    "`await fetch(url)` reaches the web hosts you list in `sites`, signed in to nothing. `await board.call(tool, input)` runs one of the tools you list in `tools`, as you: Microcode's own such as t3_thread_list, or a connected server's as server/tool. It gives the tool's result and throws when it fails. Anything not listed is refused, and a tool that changes something asks the user, so call it from a click.",
    "`board.live(name, { every, load, draw })` keeps data fresh: `load` is an async function, run every `every` seconds while the user has the Board open, with no model turn; `draw(data, { at, error })` gets what it returned. The last data is kept and shown at once the next time. Return only what you draw, and let `load` throw when it cannot get the data, never a stand-in such as 0: the card then says so.",
    "`board.save(value)` keeps a small value, such as ticked boxes, and `board.state((value) => ...)` gets it now and on every change; it outlives reloads and shows on every device.",
    `Helpers you may use, each drawing into an element or an id (added when missing) and updating it in place: ${PIECE_HELPER_GUIDE}.`,
    'Example: `sites` `["api.github.com"]`, `code` `<script>board.live("repo", { every: 300, load: async () => { const r = await fetch("https://api.github.com/repos/vitejs/vite"); if (!r.ok) throw new Error("GitHub answered " + r.status); return (await r.json()).stargazers_count; }, draw: (stars) => board.number("stars", { label: "Stars", value: stars }) })</script>`.',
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
    HtmlRender.HtmlRender,
  ],
})
  .annotate(Tool.Title, "Update its Board card")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true)
  // Deferred, a bot asked for something live reaches for a one-off page instead.
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.onlyForBoardCards);

export const BoardCardToolkit = Toolkit.make(BoardCardTool);

function preview(data: unknown) {
  const text = JSON.stringify(data) ?? "";
  return text.length <= PREVIEW_CHARS ? data : `${text.slice(0, PREVIEW_CHARS)}… (cut)`;
}

function shown(piece: BoardPiece, whole: boolean): BoardCardResult["pieces"][number] {
  const live = Object.entries(piece.results);
  return {
    name: piece.name,
    status: piece.paused ? "paused" : "shown",
    ...(piece.sites.length === 0 ? {} : { sites: piece.sites }),
    ...(piece.tools.length === 0 ? {} : { tools: piece.tools }),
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
    const htmlRender = yield* HtmlRender.HtmlRender;
    const requests = yield* PieceRequests.PieceRequests;
    const card = yield* BoardPieces.BoardPieceService;
    const { threadId, name, writtenAt } = piece;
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
      html: pieceLookPage(piece, PAGE_REACH_ORIGIN),
      threadId,
      width: BOARD_CARD_WIDTH,
      localImages: false,
      sealed: { path: PIECE_LOOK_PATH, answer, settled: PIECE_LOOK_SETTLED },
    });
    const mistakes = consoleMessages.filter(({ level }) => level === "error");
    return {
      ...(mistakes.length === 0 ? {} : { mistakes: mistakes.map(({ text }) => text) }),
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
      const piece = yield* card.write(threadId, { name, ...input }).pipe(toFailure);
      const seen = yield* look(piece);
      return { pieces: [shown(yield* card.get(piece).pipe(toFailure), false)], ...seen };
    }),
  ),
});
