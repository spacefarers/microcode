import { CheckIcon, SquareIcon } from "lucide-react";
import { msg, useGT, useMessages } from "gt-react";
import type { OrchestrationV2PlanStep, RunId } from "@t3tools/contracts";
import { cn } from "../lib/utils";
import type { TaskListPlan } from "../session-logic";
import { textDirection } from "../textDirection";

const STATUS_LABEL = {
  pending: msg({ context: "task step that has not started" })`Pending`,
  running: msg("Running"),
  completed: msg("Completed"),
};

/** The task list the current run is working through, or null once it ends or before it writes one. */
export function liveTaskList(
  plan: TaskListPlan | null,
  run: { readonly id: RunId | null; readonly isWorking: boolean },
): TaskListPlan | null {
  return plan !== null && run.isWorking && (plan.reportedByRunId ?? plan.runId) === run.id
    ? plan
    : null;
}

function StepIcon({ status }: { status: OrchestrationV2PlanStep["status"] }) {
  if (status === "completed") return <CheckIcon className="text-success" />;
  return (
    <SquareIcon
      className={status === "running" ? "fill-current text-primary" : "text-muted-foreground/50"}
    />
  );
}

/** The agent's steps under the working line, as Claude Code shows them. */
export function LiveTaskSteps({ plan }: { plan: TaskListPlan }) {
  const gt = useGT();
  const m = useMessages();
  return (
    <ul
      aria-label={gt`Tasks`}
      className="mx-auto flex max-h-60 w-full max-w-(--chat-content-max-width) flex-col gap-1 overflow-y-auto px-1 pb-3 text-sm"
    >
      {plan.steps.map((step) => (
        <li key={step.id} className="flex min-w-0 items-start gap-2">
          <span aria-hidden className="flex h-5 shrink-0 items-center [&>svg]:size-3.5">
            <StepIcon status={step.status} />
          </span>
          <span
            dir={textDirection(step.text)}
            className={cn(
              "min-w-0 wrap-anywhere",
              step.status === "running"
                ? "font-medium text-foreground"
                : step.status === "completed"
                  ? "text-muted-foreground/60 line-through"
                  : "text-muted-foreground",
            )}
          >
            <span className="sr-only">{m(STATUS_LABEL[step.status])}: </span>
            {step.text}
          </span>
        </li>
      ))}
    </ul>
  );
}
