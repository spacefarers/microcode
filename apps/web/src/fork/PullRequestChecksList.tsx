import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  PullRequestCapabilities,
  PullRequestCheck,
  PullRequestRef,
} from "@t3tools/contracts/pullRequest";
import type { PullRequestCheckLog } from "@t3tools/contracts/pullRequestCheckActions";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { ChevronDownIcon, ChevronRightIcon, EllipsisIcon } from "lucide-react";
import { msg, part, plural, T, useGT, useMessages, Var, type Msg } from "gt-react";
import { useState, type ReactNode } from "react";

import { RelativeTime } from "~/components/RelativeTime";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { toastManager } from "~/components/ui/toast";
import {
  PullRequestCheckStatusIcon,
  pullRequestCheckStatusLabel,
} from "~/components/pullRequest/pullRequestPresentation";
import { readableFailure } from "~/components/pullRequest/pullRequestDetail.logic";
import { cn } from "~/lib/utils";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { useAtomCommand } from "~/state/use-atom-command";

type CheckGroup = "failing" | "action" | "expected" | "running" | "skipped" | "neutral" | "success";

// GitHub's merge box order: what needs attention first, then what is still to come.
const GROUP_ORDER: ReadonlyArray<CheckGroup> = [
  "failing",
  "action",
  "expected",
  "running",
  "skipped",
  "neutral",
  "success",
];

const GROUP_BAR_CLASS: Record<CheckGroup, string> = {
  failing: "bg-destructive",
  action: "bg-amber-500",
  expected: "bg-amber-500/60",
  running: "bg-amber-500",
  skipped: "bg-muted-foreground/30",
  neutral: "bg-muted-foreground/30",
  success: "bg-emerald-500",
};

function groupOf(check: PullRequestCheck): CheckGroup {
  switch (check.status) {
    case "failure":
    case "cancelled":
      return "failing";
    case "action-required":
      return "action";
    case "pending":
      return check.startedAt === undefined ? "expected" : "running";
    case "skipped":
      return "skipped";
    case "neutral":
      return "neutral";
    case "success":
      return "success";
  }
}

function groupLabel(group: CheckGroup, count: number): string | Msg {
  switch (group) {
    case "failing":
      return msg`${plural({ count }, { one: part`${{ count }} failing check`, other: part`${{ count }} failing checks` })}`;
    case "action":
      return msg`${plural({ count }, { one: part`${{ count }} check awaiting action`, other: part`${{ count }} checks awaiting action` })}`;
    case "expected":
      return msg`${plural({ count }, { one: part`${{ count }} pending check`, other: part`${{ count }} pending checks` })}`;
    case "running":
      return msg`${plural({ count }, { one: part`${{ count }} in progress check`, other: part`${{ count }} in progress checks` })}`;
    case "skipped":
      return msg`${plural({ count }, { one: part`${{ count }} skipped check`, other: part`${{ count }} skipped checks` })}`;
    case "neutral":
      return msg`${plural({ count }, { one: part`${{ count }} neutral check`, other: part`${{ count }} neutral checks` })}`;
    case "success":
      return msg`${plural({ count }, { one: part`${{ count }} successful check`, other: part`${{ count }} successful checks` })}`;
  }
}

function displayName(check: PullRequestCheck) {
  const workflow = check.workflow;
  return workflow === undefined || check.name.startsWith(`${workflow} / `)
    ? check.name
    : `${workflow} / ${check.name}`;
}

function checkDurationMs(check: PullRequestCheck): number | null {
  if (check.startedAt === undefined || check.completedAt === undefined) return null;
  const ms = Date.parse(check.completedAt) - Date.parse(check.startedAt);
  // Commit statuses carry one timestamp, so they have no duration to show.
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

function hasTiming(check: PullRequestCheck) {
  return check.status === "pending" || checkDurationMs(check) !== null;
}

function CheckTiming({ check }: { check: PullRequestCheck }) {
  const resolve = useMessages();
  const ms = checkDurationMs(check);
  if (ms !== null) {
    return (
      <T>
        Took <Var>{formatDuration(ms, resolve)}</Var>
      </T>
    );
  }
  if (check.status !== "pending") return null;
  if (check.startedAt === undefined) return <T context="a check not reported yet">Expected</T>;
  return (
    <T>
      Started{" "}
      <Var>
        <RelativeTime timestamp={check.startedAt} />
      </Var>
    </T>
  );
}

function CheckRow({
  check,
  environmentId,
  reference,
  capabilities,
  canRerun,
  openCheck,
  actions,
}: {
  check: PullRequestCheck;
  environmentId: EnvironmentId;
  reference: PullRequestRef;
  capabilities: Pick<PullRequestCapabilities, "checkLogs" | "rerunChecks">;
  canRerun: boolean;
  openCheck: (url: string) => void;
  actions?: ReactNode;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const [log, setLog] = useState<PullRequestCheckLog | "loading" | null>(null);
  const readLogs = useAtomCommand(pullRequestEnvironment.checkLogs, { reportFailure: false });
  const rerun = useAtomCommand(pullRequestEnvironment.rerunChecks, { reportFailure: false });
  const finished = check.status !== "pending";
  const canReadLog =
    capabilities.checkLogs === true && check.url !== null && check.placeholder !== true;
  const canRerunCheck =
    capabilities.rerunChecks === true && canRerun && finished && check.placeholder !== true;
  const name = displayName(check);

  const toggleLog = async () => {
    if (log !== null) {
      setLog(null);
      return;
    }
    setLog("loading");
    const result = await readLogs({
      environmentId,
      input: { ...reference, check: check.name, tailLines: 200 },
    });
    if (result._tag === "Failure") {
      setLog(null);
      toastManager.add({
        type: "error",
        title: resolve(msg("Could not read the check's log")),
        description: readableFailure(squashAtomCommandFailure(result), ""),
      });
      return;
    }
    setLog(result.value[0] ?? { name, url: check.url, log: null, truncated: false, detail: null });
  };

  const rerunCheck = async () => {
    const result = await rerun({ environmentId, input: { ...reference, check: check.name } });
    const outcome = result._tag === "Success" ? result.value[0] : undefined;
    if (result._tag === "Failure" || outcome?.rerun !== true) {
      toastManager.add({
        type: "error",
        title: resolve(msg`Could not re-run ${{ name }}`),
        description:
          result._tag === "Failure"
            ? readableFailure(squashAtomCommandFailure(result), "")
            : (outcome?.detail ?? undefined),
      });
      return;
    }
    toastManager.add({ type: "success", title: resolve(msg`Re-running ${{ name }}`) });
  };

  const hasMenu = check.url !== null || canReadLog || canRerunCheck;
  return (
    <li className="group">
      <div className="flex items-start gap-2 rounded-md px-2 py-1.5 text-xs leading-5 hover:bg-accent/60">
        <span className="mt-0.5">
          <PullRequestCheckStatusIcon status={check.status} />
        </span>
        <button
          type="button"
          disabled={check.url === null}
          onClick={() => check.url && openCheck(check.url)}
          className={cn(
            "min-w-0 flex-1 text-left",
            check.url === null ? "cursor-default" : "cursor-pointer",
          )}
        >
          <span className="font-medium wrap-anywhere">{name}</span>{" "}
          <span className="text-muted-foreground">
            <CheckTiming check={check} />
            {check.description ? (
              <>
                {hasTiming(check) ? ": " : null}
                <span className="italic">{check.description}</span>
              </>
            ) : (
              <span className="sr-only">{pullRequestCheckStatusLabel(check, resolve)}</span>
            )}
          </span>
        </button>
        {check.required === true ? (
          <Badge variant="outline" size="sm" className="mt-0.5">
            <T context="a check branch rules require">Required</T>
          </Badge>
        ) : null}
        {actions}
        {hasMenu ? (
          <Menu>
            <MenuTrigger
              render={<Button size="icon-xs" variant="ghost" />}
              aria-label={gt`More actions for ${{ name }}`}
            >
              <EllipsisIcon aria-hidden className="size-3.5" />
            </MenuTrigger>
            <MenuPopup align="end">
              {check.url !== null ? (
                <MenuItem onClick={() => check.url && openCheck(check.url)}>
                  <T>View details</T>
                </MenuItem>
              ) : null}
              {canReadLog ? (
                <MenuItem onClick={() => void toggleLog()}>
                  {log === null ? <T>Show log</T> : <T>Hide log</T>}
                </MenuItem>
              ) : null}
              {canRerunCheck ? (
                <MenuItem onClick={() => void rerunCheck()}>
                  <T context="verb, run a CI check again">Re-run</T>
                </MenuItem>
              ) : null}
            </MenuPopup>
          </Menu>
        ) : null}
      </div>
      {log === null ? null : (
        <div className="ms-7 me-2 mb-1.5">
          {log === "loading" ? (
            <p className="text-muted-foreground text-xs">
              <T>Loading log…</T>
            </p>
          ) : log.log === null ? (
            <p className="text-muted-foreground text-xs">{log.detail ?? gt`No log available.`}</p>
          ) : (
            <pre
              ref={scrollToEnd}
              className="max-h-80 overflow-auto rounded-md border bg-muted/40 p-2 font-mono text-2xs leading-4 whitespace-pre-wrap wrap-anywhere"
            >
              {log.truncated ? `…\n${log.log}` : log.log}
            </pre>
          )}
        </div>
      )}
    </li>
  );
}

// The failure is almost always at the end of the tail.
function scrollToEnd(element: HTMLPreElement | null) {
  if (element) element.scrollTop = element.scrollHeight;
}

/** GitHub's merge box checks: counted, grouped by state, each with details, its log and re-run. */
export function PullRequestChecksList({
  checks,
  environmentId,
  reference,
  capabilities,
  openCheck,
  renderActions,
}: {
  checks: ReadonlyArray<PullRequestCheck>;
  environmentId: EnvironmentId;
  reference: PullRequestRef;
  capabilities: Pick<PullRequestCapabilities, "checkLogs" | "rerunChecks">;
  openCheck: (url: string) => void;
  renderActions?: (check: PullRequestCheck) => ReactNode;
}) {
  const resolve = useMessages();
  const canRerun = useAtomValue(pullRequestEnvironment.rerunChecks.permissionAtom(environmentId));
  const groups = new Map<CheckGroup, PullRequestCheck[]>();
  for (const check of checks) {
    const group = groupOf(check);
    groups.set(group, [...(groups.get(group) ?? []), check]);
  }
  const present = GROUP_ORDER.filter((group) => groups.has(group));
  const needsAttention = present.some((group) => group !== "success" && group !== "skipped");
  const [toggled, setToggled] = useState<ReadonlySet<CheckGroup>>(new Set());
  // Skipped checks start folded, and passing ones too while anything else still needs a look.
  const isOpen = (group: CheckGroup) =>
    toggled.has(group) === (group === "skipped" || (needsAttention && group === "success"));
  const toggle = (group: CheckGroup) => {
    const next = new Set(toggled);
    if (!next.delete(group)) next.add(group);
    setToggled(next);
  };

  return (
    <div className="flex flex-col gap-2">
      {present.length > 1 ? (
        <p className="px-2 text-xs text-muted-foreground">
          {present.map((group) => resolve(groupLabel(group, groups.get(group)!.length))).join(", ")}
        </p>
      ) : null}
      <div className="mx-2 flex h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        {present.map((group) => (
          <span
            key={group}
            className={GROUP_BAR_CLASS[group]}
            style={{ width: `${(groups.get(group)!.length / checks.length) * 100}%` }}
          />
        ))}
      </div>
      {present.map((group) => {
        const list = groups.get(group)!;
        const open = isOpen(group);
        return (
          <section key={group}>
            <button
              type="button"
              aria-expanded={open}
              onClick={() => toggle(group)}
              className="flex items-center gap-1 px-2 py-1 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              {open ? (
                <ChevronDownIcon aria-hidden className="size-3" />
              ) : (
                <ChevronRightIcon aria-hidden className="size-3" />
              )}
              {resolve(groupLabel(group, list.length))}
            </button>
            {open ? (
              <ul>
                {list.map((check, index) => (
                  <CheckRow
                    // oxlint-disable-next-line react/no-array-index-key -- Check names can repeat.
                    key={`${index}:${check.name}:${check.url ?? ""}`}
                    check={check}
                    environmentId={environmentId}
                    reference={reference}
                    capabilities={capabilities}
                    canRerun={canRerun}
                    openCheck={openCheck}
                    actions={renderActions?.(check)}
                  />
                ))}
              </ul>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
