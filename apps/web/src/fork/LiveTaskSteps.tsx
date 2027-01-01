// microcode: live checklist of the agent's current steps above the composer.
import type { OrchestrationV2PlanStep } from "@t3tools/contracts/orchestrationV2";
import type { RunId } from "@t3tools/contracts/baseSchemas";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { msg, useGT, useMessages } from "gt-react";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { useState } from "react";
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

function StepGlyph({ status }: { status: OrchestrationV2PlanStep["status"] }) {
  if (status === "completed") {
    return <CheckIcon className="size-3 text-success/80" strokeWidth={2.25} />;
  }
  if (status === "running") {
    return <span className="size-1.5 rounded-full bg-primary" />;
  }
  return <span className="size-2 rounded-full border border-muted-foreground/40" />;
}

/** Minimal collapsible task checklist at the end of the timeline while an agent run is active. */
export function LiveTaskSteps({ plan }: { plan: TaskListPlan }) {
  const gt = useGT();
  const m = useMessages();
  const [collapsed, setCollapsed] = useState(false);

  const total = plan.steps.length;
  const done = plan.steps.filter((step) => step.status === "completed").length;
  const activeStep =
    plan.steps.find((step) => step.status === "running") ??
    plan.steps.find((step) => step.status === "pending");

  return (
    <section
      data-slot="live-task-steps"
      aria-label={gt`Tasks`}
      className="mx-auto w-full max-w-(--chat-content-max-width) px-1 pb-2.5"
    >
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((value) => !value)}
        className="group inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-md py-0.5 text-left text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span>{gt`Tasks`}</span>
        <span
          className={cn(
            "tabular-nums",
            done === total && total > 0 ? "text-success-foreground" : "text-muted-foreground/75",
          )}
        >
          {done}/{total}
        </span>
        {collapsed && activeStep ? (
          <>
            <span aria-hidden className="text-muted-foreground/45">
              ·
            </span>
            <span
              dir={textDirection(activeStep.text)}
              className="min-w-0 truncate text-foreground/80"
            >
              {activeStep.text}
            </span>
          </>
        ) : null}
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 text-muted-foreground/60 transition-transform duration-150 group-hover:text-muted-foreground",
            collapsed && "-rotate-90",
          )}
        />
      </button>

      {!collapsed ? (
        <ul className="mt-1 flex max-h-48 flex-col gap-0.5 overflow-y-auto text-xs leading-5">
          {plan.steps.map((step) => {
            const isRunning = step.status === "running";
            const isCompleted = step.status === "completed";
            return (
              <li
                key={step.id}
                data-step-status={step.status}
                className="flex min-w-0 items-start gap-2"
              >
                <span aria-hidden className="flex h-5 w-3.5 shrink-0 items-center justify-center">
                  <StepGlyph status={step.status} />
                </span>
                <span
                  dir={textDirection(step.text)}
                  className={cn(
                    "min-w-0 wrap-anywhere",
                    isRunning
                      ? "font-medium text-foreground"
                      : isCompleted
                        ? "text-muted-foreground/55"
                        : "text-muted-foreground/85",
                  )}
                >
                  <span className="sr-only">{m(STATUS_LABEL[step.status])}: </span>
                  {step.text}
                  {step.durationMs !== undefined ? (
                    <span className="ms-1.5 font-mono text-2xs text-muted-foreground/45 tabular-nums">
                      {formatDuration(step.durationMs, m)}
                    </span>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
