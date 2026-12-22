import type { ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";

import type { McpInvocationScope } from "../mcp/McpInvocationContext.ts";

export interface OwnToolResult {
  readonly content: ReadonlyArray<unknown>;
  readonly structuredContent?: unknown;
  readonly isError?: boolean | undefined;
}

export interface OwnToolCalls {
  /** The tool as `threadId` is offered it, or null when it is not. */
  readonly find: (
    threadId: ThreadId,
    name: string,
  ) => Effect.Effect<{ readonly title: string; readonly readOnly: boolean } | null>;
  /** Runs it as `threadId`, with that thread's access and no more. */
  readonly call: (
    threadId: ThreadId,
    name: string,
    input: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<OwnToolResult, string>;
}

/**
 * Microcode's own tools for callers inside the server. The MCP server offers them once it is up,
 * since it is built after most of what wants to call them.
 */
export class OwnTools extends Context.Service<
  OwnTools,
  {
    readonly offer: (calls: OwnToolCalls) => Effect.Effect<void>;
    readonly calls: Effect.Effect<OwnToolCalls, string>;
  }
>()("t3/fork/ownTools") {}

export const layer = Layer.sync(OwnTools, () => {
  let offered: OwnToolCalls | null = null;
  return OwnTools.of({
    offer: Effect.fnUntraced(function* (calls) {
      offered = yield* Effect.succeed(calls);
    }),
    calls: Effect.suspend(() =>
      offered === null ? Effect.fail("Its tools are still starting.") : Effect.succeed(offered),
    ),
  });
});

/** One of the MCP server's registrations, as far as this needs it. */
interface Registration {
  readonly tool: {
    readonly name: string;
    readonly title?: string | undefined;
    readonly annotations?: unknown;
  };
  readonly annotations: Context.Context<never>;
}

/**
 * Calls into the MCP server from inside this one. Only tools that make sense without a turn are
 * offered: one that acts on the caller's own turn or card has none to act on, and could rewrite
 * what the calling piece declared.
 */
export const ownToolCalls = <Failure>(server: {
  readonly tools: () => ReadonlyArray<Registration>;
  readonly offeredTo: (scope: McpInvocationScope, registration: Registration) => boolean;
  readonly callTool: (
    scope: McpInvocationScope,
    name: string,
    input: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<OwnToolResult, Failure>;
  readonly messageOf: (failure: Failure) => string;
  /** The access the thread's own calls have, or null when the thread is gone. */
  readonly scopeOf: (threadId: ThreadId) => Effect.Effect<McpInvocationScope | null>;
}): OwnToolCalls => {
  const find = Effect.fnUntraced(function* (threadId: ThreadId, name: string) {
    const scope = yield* server.scopeOf(threadId);
    const found = server.tools().find(({ tool }) => tool.name === name);
    if (scope === null || found === undefined || !server.offeredTo(scope, found)) return null;
    return { scope, tool: found.tool };
  });
  return {
    find: (threadId, name) =>
      find(threadId, name).pipe(
        Effect.map((found) => {
          if (found === null) return null;
          const { annotations, title } = found.tool;
          const notes = Predicate.isObject(annotations) ? annotations : {};
          return {
            title: typeof notes.title === "string" ? notes.title : (title ?? name),
            readOnly: notes.readOnlyHint === true,
          };
        }),
      ),
    call: Effect.fnUntraced(function* (threadId, name, input) {
      const found = yield* find(threadId, name);
      if (found === null)
        return yield* Effect.fail(`Its bot has no tool "${name}" a card can use.`);
      return yield* server
        .callTool(found.scope, name, input)
        .pipe(Effect.mapError(server.messageOf));
    }),
  };
};
