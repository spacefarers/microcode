import { wokenNote, wokenFullNote } from "@t3tools/shared/fork/threadWake";
import { useGT } from "gt-react";
import { AlarmClockIcon, ChevronRightIcon } from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import { WorkLogDetails, WorkLogRow } from "../components/chat/WorkLog";
import { cn } from "../lib/utils";

/** Where a sleeping agent woke itself, and what it had been waiting for. */
export function WokeUpRow({ message }: { readonly message: Parameters<typeof wokenFullNote>[0] }) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const fullNote = wokenFullNote(message) ?? "";
  const preview = wokenNote(message);
  const canExpand = fullNote.length > 0;
  const toggle = () => setExpanded((value) => !value);
  const labelText = gt`Woke up`;
  const accessibleLabel = preview ? gt`Woke up: ${{ note: preview }}` : labelText;

  const icon = (
    <span className="flex size-4 items-center justify-center text-icon-muted">
      <AlarmClockIcon aria-hidden className="block size-4 shrink-0 stroke-2" />
    </span>
  );

  const label = (
    <span className="flex min-w-0 items-baseline gap-1.5">
      <span className="shrink-0 text-muted-foreground">{labelText}</span>
      {preview ? <span className="min-w-0 truncate text-foreground">{preview}</span> : null}
    </span>
  );

  return (
    <div className="py-1" data-wake-divider="true">
      <WorkLogRow
        icon={icon}
        label={label}
        onClick={canExpand ? toggle : undefined}
        toggle={
          canExpand
            ? {
                role: "button",
                tabIndex: 0,
                "aria-label": accessibleLabel,
                "aria-expanded": expanded,
                onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
                  if (
                    event.target === event.currentTarget &&
                    (event.key === "Enter" || event.key === " ")
                  ) {
                    event.preventDefault();
                    toggle();
                  }
                },
              }
            : undefined
        }
        trailing={
          canExpand ? (
            <span
              className={cn(
                "flex size-4 shrink-0 items-center justify-center",
                !expanded &&
                  "opacity-0 transition-opacity group-hover/timeline-row:opacity-100 group-focus-within/timeline-row:opacity-100 pointer-coarse:opacity-100",
              )}
              aria-hidden
            >
              <ChevronRightIcon
                className={cn(
                  "size-3 shrink-0 text-icon-muted opacity-70 transition-transform duration-200",
                  expanded && "rotate-90",
                )}
              />
            </span>
          ) : null
        }
      >
        {expanded && canExpand ? (
          <WorkLogDetails kind="text">
            <p className="whitespace-pre-wrap wrap-anywhere text-xs leading-relaxed text-muted-foreground">
              {fullNote}
            </p>
          </WorkLogDetails>
        ) : null}
      </WorkLogRow>
    </div>
  );
}
