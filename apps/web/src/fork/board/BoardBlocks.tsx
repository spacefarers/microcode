import type { BoardBlock } from "@t3tools/contracts";

import { cn } from "../../lib/utils";
import { boardAnchor, keyed } from "./boardAnchors";

const toneText = {
  good: "text-success-foreground",
  bad: "text-destructive-foreground",
  neutral: "",
} as const;

const toneBar = {
  good: "bg-success",
  bad: "bg-destructive",
  neutral: "bg-primary/70",
} as const;

const checkMark = { done: "✓", pending: "◌", failed: "✕" } as const;
const checkTone = {
  done: "text-success-foreground",
  pending: "text-muted-foreground",
  failed: "text-destructive-foreground",
} as const;

const findingTone = {
  info: "border-info/50 bg-info/8",
  warning: "border-warning/50 bg-warning/8",
  critical: "border-destructive/50 bg-destructive/8",
} as const;

/** One of the Board's fixed components. Values are shown as text; nothing is rendered as markup. */
function Block({ block }: { block: BoardBlock }) {
  switch (block.kind) {
    case "kpis":
      return (
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {keyed(block.items).map(({ key: index, item }) => (
            <div key={index} className="min-w-0" {...boardAnchor(`${item.label}: ${item.value}`)}>
              <div
                className={cn(
                  "font-mono text-base font-semibold",
                  toneText[item.tone ?? "neutral"],
                )}
              >
                {item.value}
              </div>
              <div className="text-2xs text-muted-foreground">{item.label}</div>
            </div>
          ))}
        </div>
      );
    case "bars": {
      const max = Math.max(...block.items.map((item) => Math.abs(item.value)), 0) || 1;
      return (
        <div className="flex flex-col gap-1.5" {...boardAnchor(`chart: ${block.label}`)}>
          <div className="text-2xs text-muted-foreground">{block.label}</div>
          <div className="flex h-24 items-end gap-1.5">
            {keyed(block.items).map(({ key: index, item }) => (
              <div
                key={index}
                className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-0.5"
                {...boardAnchor(`${item.label}: ${item.value}${block.unit ?? ""}`)}
              >
                <span className="font-mono text-3xs text-muted-foreground">
                  {item.value}
                  {block.unit ?? ""}
                </span>
                <i
                  className={cn("block w-full rounded-sm", toneBar[item.tone ?? "neutral"])}
                  style={{ height: `${Math.max(2, (Math.abs(item.value) / max) * 100)}%` }}
                />
                <span className="truncate font-mono text-3xs text-muted-foreground">
                  {item.label}
                </span>
              </div>
            ))}
          </div>
        </div>
      );
    }
    case "table":
      return (
        <table
          className="w-full border-collapse text-xs"
          {...boardAnchor(`table: ${block.columns.join(", ")}`)}
        >
          <thead>
            <tr>
              {keyed(block.columns).map(({ key: index, item: column }) => (
                <th
                  key={index}
                  className="border-b border-border py-1 pe-2 text-start font-mono text-2xs font-medium text-muted-foreground"
                >
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {keyed(block.rows).map(({ key: rowIndex, item: row }) => (
              <tr key={rowIndex} {...boardAnchor(`row: ${row.join(" | ")}`)}>
                {keyed(row).map(({ key: cellIndex, item: cell }) => (
                  <td key={cellIndex} className="border-b border-border/50 py-1 pe-2">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    case "progress": {
      const share = block.total > 0 ? Math.min(1, Math.max(0, block.done / block.total)) : 0;
      return (
        <div
          className="flex flex-col gap-1"
          {...boardAnchor(`progress: ${block.label} ${block.done}/${block.total}`)}
        >
          <div className="flex justify-between text-xs">
            <span>{block.label}</span>
            <span className="font-mono text-muted-foreground">
              {block.done} / {block.total}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
            <i className="block h-full bg-primary/70" style={{ width: `${share * 100}%` }} />
          </div>
        </div>
      );
    }
    case "checks":
      return (
        <ul className="flex flex-col gap-1 text-xs">
          {keyed(block.items).map(({ key: index, item }) => (
            <li key={index} className="flex gap-2" {...boardAnchor(`${item.state}: ${item.label}`)}>
              <span className={cn("w-3 font-mono", checkTone[item.state])}>
                {checkMark[item.state]}
              </span>
              <span className={item.state === "pending" ? "text-muted-foreground" : ""}>
                {item.label}
              </span>
            </li>
          ))}
        </ul>
      );
    case "finding":
      return (
        <div
          className={cn(
            "rounded-md border px-2.5 py-1.5 text-xs",
            findingTone[block.tone ?? "info"],
          )}
          {...boardAnchor(`finding: ${block.text}`)}
        >
          {block.text}
        </div>
      );
  }
}

export function BoardBlocks({ blocks }: { blocks: readonly BoardBlock[] }) {
  return keyed(blocks).map(({ key, item }) => <Block key={key} block={item} />);
}
