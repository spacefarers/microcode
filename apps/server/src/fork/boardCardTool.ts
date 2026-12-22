import {
  BOARD_CARD_WIDTH,
  BOARD_PIECE_DEFAULT_NAME,
  BOARD_PIECE_LIMITS,
  BoardCardInput,
  BoardCardResult,
  type BoardPiece,
  type BoardPieceError,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import { PIECE_HELPER_GUIDE } from "@t3tools/shared/fork/pieceHelpers";
import { pieceLookPage } from "@t3tools/shared/fork/piecePage";
import * as Effect from "effect/Effect";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as HtmlRender from "../htmlRender/HtmlRender.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as BoardPieces from "./boardPieces.ts";

const limits = BOARD_PIECE_LIMITS;
/** How much of a command's data a list shows; asking for one piece shows all of it. */
const PREVIEW_CHARS = 600;
const LOOK_TIMEOUT = "15 seconds";

export const BoardCardTool = Tool.make("board_card", {
  description: [
    "Put code on your card on the Board, in named pieces you add, change or remove one at a time. What you leave out stays.",
    "`code` is plain HTML and JavaScript for a sandboxed page as tall as its content. It has no network: everything outside comes from `commands`.",
    'The server runs each command in your folder, with your access and no model turn, every `every` seconds while the user has the Board open. In the code, `board.live("name", (data, { at, error }) => ...)` gets each new result, parsed when it is JSON. Commands are fixed here; code cannot start others.',
    "`board.save(value)` keeps a small value, such as ticked boxes or recent readings, and `board.state((value) => ...)` gets it now and on every change; it outlives reloads and shows on every device.",
    `Helpers you may use, each drawing into an element or an id (added when missing) and updating it in place: ${PIECE_HELPER_GUIDE}.`,
    'Example: `code` `<script>board.live("prs", (prs) => board.number("open", { label: "Open PRs", value: prs.length }))</script>` with `commands` `[{ "name": "prs", "run": "gh pr list --json number" }]`.',
    "Colors are theme variables: --foreground, --muted-foreground (quiet text), --muted (quiet fill), --border, --primary, --success, --warning, --destructive, --chart-1 to --chart-5. Leave the page background alone.",
    "Commands run once now, and nothing is saved if one fails. They need a thread with full access. Have them read credentials where they are stored, and never print them.",
    `A run gets ${limits.timeoutSeconds} seconds and ${limits.outputBytes / 1000} KB.`,
    "You get back a picture of the piece with its real data, and any mistakes: look at it, and fix what is missing or hard to read before you say it is done.",
    "With only `name`: that piece's code, data and picture. With nothing: everything on your card, and any error.",
  ].join(" "),
  parameters: BoardCardInput,
  success: BoardCardResult,
  failure: OrchestratorMcpFailure,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    BoardPieces.BoardPieceService,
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
  return {
    name: piece.name,
    status: piece.paused ? "paused" : "shown",
    ...(piece.commands.length === 0
      ? {}
      : {
          commands: piece.commands.map(({ name, run, everySeconds }) => {
            const result = piece.results[name];
            return {
              name,
              every: everySeconds,
              ...(whole ? { run } : {}),
              ...(result?.checkedAt ? { checkedAt: result.checkedAt } : {}),
              ...(result?.error ? { error: result.error } : {}),
              data: whole ? result?.data : preview(result?.data ?? null),
            };
          }),
        }),
    ...(piece.state === null ? {} : { saved: piece.state }),
    ...(whole ? { code: piece.code } : {}),
  };
}

/** How the piece looks with its data, since the bot cannot see the Board, or why it cannot be shown. */
const look = Effect.fn("BoardCardTool.look")(
  function* (piece: BoardPiece) {
    const htmlRender = yield* HtmlRender.HtmlRender;
    const { png, width, capturedHeight, consoleMessages } = yield* htmlRender.preview({
      html: pieceLookPage(piece),
      threadId: piece.threadId,
      width: BOARD_CARD_WIDTH,
      localImages: false,
      sealed: true,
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
        return { pieces: [shown(piece, true)], ...(yield* look(piece)) };
      }
      if (remove === true) {
        yield* card.control({ threadId, name, action: "remove" }).pipe(toFailure);
        return { pieces: [{ name, status: "removed" as const }] };
      }
      const piece = yield* card.write(threadId, { name, ...input }).pipe(toFailure);
      return { pieces: [shown(piece, false)], ...(yield* look(piece)) };
    }),
  ),
});
