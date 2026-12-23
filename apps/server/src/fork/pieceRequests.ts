import {
  BOARD_PIECE_LIMITS,
  type BoardPiece,
  type BoardPieceAnswer,
  BoardPieceError,
  type BoardPieceRequest,
  type BoardPieceRequestInput,
  type ThreadId,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { boardPieceId } from "@t3tools/shared/fork/boardPieceUpdates";
import { PRODUCT_NAME } from "@t3tools/shared/productIdentity";
import { isT3McpServerName, resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Base64 from "effect/encoding/Base64";
import { HttpBody, HttpClient, HttpClientRequest, HttpMethod } from "effect/http";

import * as McpWebhookTransport from "../mcp/McpWebhookTransport.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderSessionManager from "../orchestration-v2/ProviderSessionManager.ts";
import * as BoardPieces from "./boardPieces.ts";
import { hasBoardCard } from "./bots.ts";
import { cleanJson } from "./cleanJson.ts";
import * as OwnTools from "./ownTools.ts";
import { pieceLimiter } from "./pieceLimits.ts";

const LIMITS = BOARD_PIECE_LIMITS;
const TIMEOUT = `${LIMITS.timeoutSeconds} seconds` as const;
const MAX_REDIRECTS = 5;
/** Methods that only read, which a page may use by itself. */
const READS = new Set(["GET", "HEAD"]);
/**
 * Headers a page may set. None signs it in, since code on a card never holds a credential, and none
 * can turn a request that only reads into one that does something else.
 */
const HEADERS = new Set([
  "accept",
  "accept-language",
  "content-type",
  "if-modified-since",
  "if-none-match",
]);
const TEXT = /^(?:text\/|application\/(?:[\w.-]+\+)?(?:json|xml|javascript)|image\/svg)/i;

/**
 * What the code on a card gets from outside its page. The page handles outside data and may be
 * taken over by it, so everything it asks for is checked here, at every request, against what its
 * bot declared when it wrote the piece.
 */
export class PieceRequests extends Context.Service<
  PieceRequests,
  {
    readonly request: (
      input: BoardPieceRequestInput,
    ) => Effect.Effect<BoardPieceAnswer, BoardPieceError>;
    /** The first of these tools the bot does not have, with why, or null. */
    readonly missingTool: (
      threadId: ThreadId,
      tools: ReadonlyArray<string>,
    ) => Effect.Effect<string | null>;
  }
>()("t3/fork/pieceRequests") {}

const fail = (message: string) => new BoardPieceError({ message });
const notNow = (message: string) => new BoardPieceError({ message, notNow: true });

const PLANNING = "Its bot is in plan mode, so nothing may be changed.";
interface Asked {
  readonly confirmed: boolean;
  readonly planning: boolean;
  readonly trusted: boolean;
}

interface ToolTarget {
  /** Null for Microcode's own. */
  readonly server: string | null;
  readonly tool: string;
}

/** A tool as the bot names it: `t3_thread_list`, `linear/ListIssues`, or its provider's own spelling. */
export function toolTarget(name: string): ToolTarget {
  const own = resolveT3McpToolId(name);
  if (own !== null) return { server: null, tool: own };
  const [, server, tool] =
    /^mcp__(.+?)__(.+)$/.exec(name) ??
    /^([^/]+)\/(.+)$/.exec(name) ??
    /^([^.]+)\.(.+)$/.exec(name) ??
    [];
  return server && tool ? { server, tool } : { server: null, tool: name };
}
/** Names as every provider spells them alike: Claude puts `_` for what a tool name may not hold. */
const spelled = (name: string) => name.replaceAll(/[^\w-]/g, "_");
const sameName = (a: string, b: string) => a === b || spelled(a) === spelled(b);
const sameTool = (a: ToolTarget, b: ToolTarget) =>
  (a.server === null || b.server === null ? a.server === b.server : sameName(a.server, b.server)) &&
  sameName(a.tool, b.tool);

/** Whether the bot has the tool itself, and not only its server's own app. */
function offeredToModel(meta: unknown) {
  const ui = Predicate.isObject(meta) ? meta.ui : undefined;
  const visibility = Predicate.isObject(ui) ? ui.visibility : undefined;
  return !Array.isArray(visibility) || visibility.includes("model");
}

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const parseJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

/** What a tool answered, as plain data: its structured result, else its text, parsed when it is JSON. */
function valueOf(result: OwnTools.OwnToolResult): unknown {
  if (result.structuredContent != null) return result.structuredContent;
  const text = result.content
    .flatMap((block) =>
      Predicate.isObject(block) && block.type === "text" && typeof block.text === "string"
        ? [block.text]
        : [],
    )
    .join("\n");
  return Option.getOrElse(parseJson(text), () => text);
}

const make = Effect.gen(function* () {
  const pieces = yield* BoardPieces.BoardPieceService;
  const ownTools = yield* OwnTools.OwnTools;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  // A server that runs no agents, such as one that only lists its tools, has no sessions.
  const sessions = yield* Effect.serviceOption(ProviderSessionManager.ProviderSessionManagerV2);
  // No host is let through to a private address, whatever a site's name resolves to.
  const transport = McpWebhookTransport.make([]);
  const http = Context.get(yield* Layer.build(transport.layerClient), HttpClient.HttpClient);

  const limited = pieceLimiter(LIMITS);

  const allowed = Effect.fn("PieceRequests.allowed")(function* (input: BoardPieceRequestInput) {
    const piece = yield* pieces.get(input);
    if (piece.writtenAt !== input.writtenAt)
      return yield* fail("The bot has rewritten this piece.");
    if (piece.paused) return yield* notNow("This piece is paused.");
    const thread = yield* projections
      .getThreadShell(piece.threadId)
      .pipe(Effect.orElseSucceed(() => null));
    if (
      thread === null ||
      thread.archivedAt !== null ||
      thread.settledOverride === "settled" ||
      !(yield* hasBoardCard(projections, piece.threadId))
    )
      return yield* fail("This card's bot is archived.");
    return {
      piece,
      planning: thread.interactionMode === "plan",
      /** Whether the bot itself may use what it likes without asking first. */
      trusted: thread.runtimeMode === "full-access",
    };
  });

  const get = Effect.fn("PieceRequests.fetch")(function* (
    piece: BoardPiece,
    request: Extract<BoardPieceRequest, { readonly kind: "fetch" }>,
    { confirmed, planning }: Asked,
  ) {
    const method = request.method.toUpperCase();
    if (!HttpMethod.isHttpMethod(method)) return yield* fail(`${method} is not a method.`);
    for (const name of Object.keys(request.headers))
      if (!HEADERS.has(name.toLowerCase()))
        return yield* fail(
          `A card cannot send the header "${name}". Get signed-in data with a tool, through callTool.`,
        );
    if (request.url.length > LIMITS.urlChars)
      return yield* fail(`An address can have at most ${LIMITS.urlChars} characters.`);
    if (Buffer.byteLength(encodeJson(request)) > LIMITS.requestBytes)
      return yield* fail(`A request can send at most ${LIMITS.requestBytes} bytes.`);
    /** The address, once it is a declared site; checked again for every redirect. */
    const declared = (address: string, from?: URL) => {
      if (!URL.canParse(address, from?.href)) return Effect.fail(fail(`${address} is no address.`));
      const url = new URL(address, from?.href);
      return url.protocol === "https:" &&
        url.username === "" &&
        url.password === "" &&
        piece.sites.includes(url.host)
        ? Effect.succeed(url)
        : Effect.fail(
            fail(`This piece may not reach ${url.host || address}: its bot did not declare it.`),
          );
    };
    let url = yield* declared(request.url);
    if (!READS.has(method) && planning) return yield* fail(PLANNING);
    if (!READS.has(method) && !confirmed)
      return { kind: "confirm", what: `${method} ${url.href}` } satisfies BoardPieceAnswer;
    for (let hop = 0; ; hop += 1) {
      yield* transport.check(url).pipe(Effect.mapError((error) => fail(error.message)));
      const response = yield* http
        .execute(
          HttpClientRequest.make(method)(url, {
            headers: { ...request.headers, "user-agent": PRODUCT_NAME },
            ...(request.body === undefined || READS.has(method)
              ? {}
              : { body: HttpBody.text(request.body, request.headers["content-type"]) }),
          }),
        )
        .pipe(
          Effect.provideService(HttpClient.TracerPropagationEnabled, false),
          Effect.mapError(() => fail(`${url.host} could not be reached.`)),
        );
      const { location } = response.headers;
      if (response.status >= 300 && response.status < 400 && location !== undefined) {
        // Begun and dropped, which lets its connection go; never begun, it would stay open.
        yield* response.stream.pipe(Stream.take(1), Stream.runDrain, Effect.ignore);
        // A changed address must not repeat what the person allowed for the first one.
        if (hop >= MAX_REDIRECTS || !READS.has(method))
          return yield* fail(`${url.host} sent the request elsewhere.`);
        url = yield* declared(location, url);
        continue;
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      yield* response.stream.pipe(
        Stream.takeWhile((chunk) => {
          size += chunk.byteLength;
          if (size <= LIMITS.responseBytes) chunks.push(chunk);
          return size <= LIMITS.responseBytes;
        }),
        Stream.runDrain,
        Effect.mapError(() => fail(`${url.host} stopped answering.`)),
      );
      if (size > LIMITS.responseBytes)
        return yield* fail(`${url.host} answered with over ${LIMITS.responseBytes} bytes.`);
      const bytes = Buffer.concat(chunks);
      const encoded = !TEXT.test(response.headers["content-type"] ?? "text/plain");
      return {
        kind: "response",
        url: url.href,
        status: response.status,
        headers: Object.fromEntries(
          Object.entries(response.headers).filter(([name]) => name !== "set-cookie"),
        ),
        body: encoded ? Base64.encode(bytes) : bytes.toString("utf8"),
        encoded,
      } satisfies BoardPieceAnswer;
    }
  });

  /**
   * The bot's live provider session, which holds its connected tools and their sign-ins. It is not
   * started for a card: that would cost a process for as long as anyone looks at the Board.
   */
  const connected = Effect.fn("PieceRequests.connected")(function* (threadId: ThreadId) {
    if (Option.isNone(sessions)) return null;
    const { providerThreads } = yield* projections
      .getThreadRecords(threadId, ["providerThreads"])
      .pipe(Effect.orElseSucceed(() => ({ providerThreads: [] })));
    for (const providerThread of providerThreads.toReversed()) {
      if (providerThread.providerSessionId === null) continue;
      const runtime = Option.getOrUndefined(
        yield* sessions.value
          .get(providerThread.providerSessionId)
          .pipe(Effect.orElseSucceed(() => Option.none())),
      );
      const tools: ProviderAdapter.ProviderAdapterMcpApps | undefined = runtime?.mcpApps;
      if (tools !== undefined) return { providerThread, tools };
    }
    return null;
  });

  /** The tool as the bot has it now, ready to run. */
  const findTool = Effect.fn("PieceRequests.findTool")(function* (
    threadId: ThreadId,
    { server, tool }: ToolTarget,
  ) {
    if (server === null) {
      const calls = yield* ownTools.calls.pipe(Effect.mapError(fail));
      const found = yield* calls.find(threadId, tool);
      if (found === null) return yield* fail(`Its bot has no tool "${tool}" a card can use.`);
      // Those that change something act for a bot at work, which one with a card on show rarely is,
      // and some of them run commands.
      if (!found.readOnly)
        return yield* fail(
          `"${tool}" changes things, and a card can only read with ${PRODUCT_NAME}'s own tools.`,
        );
      return {
        ...found,
        run: (input: Record<string, unknown>) =>
          calls.call(threadId, tool, input).pipe(Effect.mapError(fail)),
      };
    }
    const session = yield* connected(threadId);
    if (session === null)
      return yield* fail(
        `Its bot is asleep, and its ${server} tools with it. They work again once it runs.`,
      );
    const { providerThread, tools } = session;
    const failed = Effect.mapError(() => fail(`${server} could not be reached through its bot.`));
    const servers = yield* (tools.listServers?.({ providerThread }) ?? Effect.succeed([])).pipe(
      failed,
    );
    const real = servers.find((name) => sameName(name, server)) ?? server;
    // Its own tools have one way in, above, however their server or a tool of it is spelled.
    if (isT3McpServerName(real))
      return yield* fail(`Its bot has no tool "${tool}" a card can use.`);
    const listed = yield* tools.listTools({ providerThread, server: real }).pipe(failed);
    const found = listed.find(
      (candidate) => sameName(candidate.name, tool) && offeredToModel(candidate._meta),
    );
    if (found === undefined) return yield* fail(`Its bot has no tool "${tool}" from ${server}.`);
    const notes = Predicate.isObject(found.annotations) ? found.annotations : {};
    return {
      // Its real name too: a title is only what its server calls it.
      title: [typeof notes.title === "string" ? notes.title : null, `${real}/${found.name}`]
        .filter((part) => part !== null)
        .join(" · "),
      // A server that does not say a tool only reads is taken to mean it changes things.
      readOnly: notes.readOnlyHint === true,
      run: (input: Record<string, unknown>) =>
        tools.callTool({ providerThread, server: real, tool: found.name, arguments: input }).pipe(
          failed,
          Effect.map((result): OwnTools.OwnToolResult => result),
        ),
    };
  });

  const call = Effect.fn("PieceRequests.call")(function* (
    piece: BoardPiece,
    request: Extract<BoardPieceRequest, { readonly kind: "call" }>,
    { confirmed, planning, trusted }: Asked,
  ) {
    const target = toolTarget(request.tool);
    if (!piece.tools.some((name) => sameTool(toolTarget(name), target)))
      return yield* fail(`This piece may not use ${request.tool}: its bot did not declare it.`);
    const tool = yield* findTool(piece.threadId, target);
    // A bot that has to ask before it uses a connected server cannot have its card skip that.
    if (!tool.readOnly || (target.server !== null && !trusted)) {
      if (planning && !tool.readOnly) return yield* fail(PLANNING);
      if (!confirmed) return { kind: "confirm", what: tool.title } satisfies BoardPieceAnswer;
    }
    const result = yield* tool.run(request.input);
    const value = cleanJson(valueOf(result));
    if (Result.isFailure(value)) return yield* fail(value.failure);
    if (result.isError === true)
      return yield* fail(
        typeof value.success === "string" ? value.success : `${tool.title} did not work.`,
      );
    return { kind: "result", value: value.success } satisfies BoardPieceAnswer;
  });

  const request: PieceRequests["Service"]["request"] = (input) =>
    limited(
      boardPieceId(input),
      Effect.gen(function* () {
        const { piece, ...bot } = yield* allowed(input);
        const { request: asked, confirmed = false } = input;
        const how = { ...bot, confirmed };
        return yield* asked.kind === "fetch" ? get(piece, asked, how) : call(piece, asked, how);
      }).pipe(
        Effect.timeoutOrElse({
          duration: TIMEOUT,
          orElse: () => Effect.fail(fail(`No answer within ${TIMEOUT}.`)),
        }),
      ),
    ).pipe(Effect.withSpan("PieceRequests.request"));

  const missingTool: PieceRequests["Service"]["missingTool"] = Effect.fn(
    "PieceRequests.missingTool",
  )(function* (threadId, tools) {
    for (const name of tools) {
      const found = yield* findTool(threadId, toolTarget(name)).pipe(Effect.result);
      if (Result.isFailure(found)) return found.failure.message;
    }
    return null;
  });

  return PieceRequests.of({ request, missingTool });
});

export const layer = Layer.effect(PieceRequests, make);
