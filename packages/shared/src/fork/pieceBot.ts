import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2PlanArtifact,
  OrchestrationV2PlanStep,
  OrchestrationV2Run,
} from "@t3tools/contracts";

import { asShown } from "./botHighlight.ts";

/** How a bot or one of its threads does, in the words code on a section uses. */
export type PieceBotStatus = "working" | "waiting" | "failed" | "done";

/** What the app knows of a bot, for the code in its section: `useBot()`. */
export interface PieceBot {
  readonly name: string;
  /** `waiting` is on the person. */
  readonly status: PieceBotStatus;
  /** The status in the person's language. */
  readonly label: string;
  /** Why its last turn failed, or null when it did not. */
  readonly error: string | null;
  /** What its latest turn was asked. */
  readonly asked: string | null;
  /** The steps that turn is taking, and what the bot said last on the way; none once it is done. */
  readonly steps: ReadonlyArray<Pick<OrchestrationV2PlanStep, "text" | "status">>;
  readonly saying: string | null;
  /** Its latest answer, as Markdown. */
  readonly answer: string | null;
  /** The `name: value` lines of its replies. */
  readonly values: ReadonlyArray<{ readonly name: string; readonly value: string }>;
  /** The threads it runs, newest activity first. */
  readonly threads: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly status: PieceBotStatus;
    readonly label: string;
    readonly startedAt: string;
    readonly activeAt: string;
  }>;
}

/** The quoted lines a message may open with, such as where on the Board it was left. */
export const QUOTED_LINES = /^(?:>.*\n?)+/;

/** What a bot's latest turn is about and how far it is, from its thread. */
export function latestTurn(thread: {
  readonly runs: readonly Pick<
    OrchestrationV2Run,
    "id" | "ordinal" | "status" | "completedAt" | "userMessageId"
  >[];
  readonly messages: readonly Pick<
    OrchestrationV2ConversationMessage,
    "id" | "role" | "runId" | "text" | "notification" | "scheduledTaskId" | "idleCompaction"
  >[];
  readonly plans: readonly OrchestrationV2PlanArtifact[];
}): Pick<PieceBot, "asked" | "steps" | "saying"> {
  // Copied by the filter, so they can be sorted in place.
  const runs = thread.runs
    .filter(({ status }) => status !== "queued")
    .sort((a, b) => b.ordinal - a.ordinal);
  // A reminder, a report or a scheduled prompt starts a turn too, and is nothing it was asked.
  const asked = runs
    .map((run) => thread.messages.find(({ id }) => id === run.userMessageId))
    .find(
      (message) =>
        message && !message.notification && !message.scheduledTaskId && !message.idleCompaction,
    );
  const isAtWork = runs[0] !== undefined && runs[0].completedAt === null;
  const at = isAtWork ? runs[0]!.id : null;
  const plan = thread.plans.findLast(
    (plan) => plan.kind === "todo_list" && (plan.reportedByRunId ?? plan.runId) === at,
  );
  const said = thread.messages.findLast(
    ({ role, runId, text }) => role === "assistant" && runId === at && text.trim() !== "",
  );
  return {
    asked: asked?.text.replace(QUOTED_LINES, "").trim() || null,
    steps:
      isAtWork && plan?.kind === "todo_list"
        ? plan.steps.map(({ text, status }) => ({ text, status }))
        : [],
    saying: isAtWork && said ? asShown(said.text, false).body || null : null,
  };
}
