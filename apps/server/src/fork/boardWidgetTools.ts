import {
  BOARD_WIDGET_LIMITS,
  type BoardWidget,
  type BoardWidgetError,
  BoardWidgetInput,
  BoardWidgetResult,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import { WIDGET_COMPONENT_GUIDE } from "@t3tools/shared/fork/widgetComponents";
import * as Effect from "effect/Effect";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as BoardWidgets from "./boardWidgets.ts";

const limits = BOARD_WIDGET_LIMITS;

const BoardWidgetTool = Tool.make("board_widget", {
  description: [
    "Put a live widget on your card on the Board, or change one: fields you leave out stay.",
    "`view` is HTML. `script` is a shell command the server reruns while the user has the Board open, with no model turn; it prints JSON, such as `gh run list --json ...` or `curl ... | jq ...`.",
    "`{{path}}` in the view's text or attributes becomes that value, and `<script>onData(data => ...)</script>` draws anything else; the page updates in place.",
    `Ready-made: ${WIDGET_COMPONENT_GUIDE}. Example: \`<w-number label="Open PRs" value="{{open}}"></w-number>\`.`,
    "Colors are theme variables such as --foreground, --muted, --border, --primary, --chart-1; leave the page background alone.",
    "The page has no network: everything it shows comes from the script. Have the script read credentials where they are stored, and never print them.",
    `The script runs once now, needs a thread with full access, and gets ${limits.timeoutSeconds} seconds and ${limits.outputBytes / 1000} KB.`,
    "With no arguments: your widgets, their last data and any error.",
  ].join(" "),
  parameters: BoardWidgetInput,
  success: BoardWidgetResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    BoardWidgets.BoardWidgetService,
  ],
})
  .annotate(Tool.Title, "Update its Board card")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true)
  // Deferred, a bot asked for something live reaches for a one-off page instead.
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.onlyForBoardCards);

export const BoardWidgetToolkit = Toolkit.make(BoardWidgetTool);

const shown = (widget: BoardWidget): BoardWidgetResult["widgets"][number] =>
  widget.script === null
    ? { key: widget.key, status: "static" }
    : {
        key: widget.key,
        everySeconds: widget.everySeconds,
        status: widget.paused ? "paused" : widget.error === null ? "working" : "failing",
        ...(widget.checkedAt === null ? {} : { checkedAt: widget.checkedAt }),
        ...(widget.error === null ? {} : { error: widget.error }),
        data: widget.data,
      };

const failure = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const toFailure = Effect.mapError((error: BoardWidgetError) => failure(error.message));

export const layer = McpToolAccess.toLayer(BoardWidgetToolkit, {
  board_widget: McpToolAccess.actsAsCaller(({ key, remove, ...input }) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "board_widget");
      if (scope.boardCard !== true) return yield* failure("Only a bot has a card on the Board.");
      const widgets = yield* BoardWidgets.BoardWidgetService;
      const { threadId } = thread;
      if (key === undefined) {
        if (remove || Object.values(input).some((value) => value !== undefined))
          return yield* failure("Pass the widget's `key`.");
        return { widgets: (yield* widgets.list(threadId).pipe(toFailure)).map(shown) };
      }
      if (remove === true) {
        yield* widgets.control({ threadId, key, action: "remove" }).pipe(toFailure);
        return { widgets: [{ key, status: "removed" as const }] };
      }
      return { widgets: [shown(yield* widgets.set(threadId, { key, ...input }).pipe(toFailure))] };
    }),
  ),
});
