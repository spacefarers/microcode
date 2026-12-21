// microcode: live checklist of the agent's current steps above the composer.
import type { OrchestrationV2PlanStep, RunId } from "@t3tools/contracts";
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
    return (
      <span className="flex size-3.5 items-center justify-center rounded-full bg-success/14 text-success">
        <CheckIcon className="size-2.5" strokeWidth={2.75} />
      </span>
    );
  }
  if (status === "running") {
    return (
      <span className="flex size-3.5 items-center justify-center rounded-full border border-primary/50 bg-primary/14">
        <span className="size-1.5 rounded-full bg-primary" />
      </span>
    );
  }
  return <span className="size-3.5 rounded-full border border-muted-foreground/30" />;
}

/** Minimal collapsible task checklist above the composer while an agent run is active. */
export function LiveTaskSteps({ plan }: { plan: TaskListPlan }) {
  const gt = useGT();
  const m = useMessages();
  const [collapsed, setCollapsed] = useState(false);

  const total = plan.steps.length;
  const done = plan.steps.filter((step) => step.status === "completed").length;
  const activeStep =
    plan.steps.find((step) => step.status === "running") ??
    plan.steps.find((step) => step.status === "pending");
  const progressPercent = total > 0 ? Math.round((done / total) * 100) : 0;

  return (
    <section
      data-slot="live-task-steps"
      aria-label={gt`Tasks`}
      className="mx-auto mb-2.5 w-full max-w-(--chat-content-max-width) overflow-hidden rounded-xl border border-border/70 bg-card/60"
    >
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((value) => !value)}
        className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-foreground/3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="font-mono text-2xs font-medium tracking-wider text-muted-foreground uppercase">
          {gt`Tasks`}
        </span>
        <span
          className={cn(
            "font-mono text-2xs tabular-nums",
            done === total && total > 0 ? "text-success-foreground" : "text-muted-foreground/85",
          )}
        >
          {done}/{total}
        </span>
        <span
          aria-hidden
          className="h-0.5 w-14 shrink-0 overflow-hidden rounded-full bg-foreground/10"
        >
          <span
            className="block h-full rounded-full bg-primary transition-[width] duration-200 ease-out"
            style={{ width: `${progressPercent}%` }}
          />
        </span>
        {collapsed && activeStep ? (
          <span
            dir={textDirection(activeStep.text)}
            className="min-w-0 flex-1 truncate text-xs font-medium text-foreground/90"
          >
            {activeStep.text}
          </span>
        ) : (
          <span className="flex-1" />
        )}
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-150",
            collapsed && "-rotate-90",
          )}
        />
      </button>

      {!collapsed ? (
        <ul className="flex max-h-56 flex-col gap-0.5 overflow-y-auto border-t border-border/50 px-1.5 py-1.5 text-xs leading-snug">
          {plan.steps.map((step) => {
            const isRunning = step.status === "running";
            const isCompleted = step.status === "completed";
            return (
              <li
                key={step.id}
                data-step-status={step.status}
                className={cn(
                  "flex min-w-0 items-center gap-2.5 rounded-lg px-2 py-1 transition-colors",
                  isRunning && "bg-primary/8",
                )}
              >
                <span aria-hidden className="flex shrink-0 items-center">
                  <StepGlyph status={step.status} />
                </span>
                <span
                  dir={textDirection(step.text)}
                  className={cn(
                    "min-w-0 flex-1 wrap-anywhere",
                    isRunning
                      ? "font-medium text-foreground"
                      : isCompleted
                        ? "text-muted-foreground/65"
                        : "text-muted-foreground/90",
                  )}
                >
                  <span className="sr-only">{m(STATUS_LABEL[step.status])}: </span>
                  {step.text}
                </span>
                {step.durationMs !== undefined ? (
                  <span className="shrink-0 font-mono text-2xs text-muted-foreground/55 tabular-nums">
                    {formatDuration(step.durationMs, m)}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
