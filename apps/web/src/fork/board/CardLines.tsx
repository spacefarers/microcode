import type { CardLine } from "@t3tools/shared/fork/cardLines";
import { useGT } from "gt-react";
import type { ComponentProps } from "react";

import ChatMarkdown from "../../components/ChatMarkdown";
import { partProps } from "./anchors";

const PERCENT = /^(\d+(?:\.\d+)?)\s*%$/;
const FRACTION = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/;
const SERIES = /^-?\d+(?:\.\d+)?(?:\s*,\s*-?\d+(?:\.\d+)?){2,}$/;

/** How much of a progress value is done, from `n%` or `n/m`, or null when it is not one. */
function progressOf(value: string) {
  const percent = PERCENT.exec(value);
  if (percent) return Number(percent[1]) / 100;
  const fraction = FRACTION.exec(value);
  return fraction && Number(fraction[2]) > 0 ? Number(fraction[1]) / Number(fraction[2]) : null;
}

function Spark({ values }: { values: number[] }) {
  const low = Math.min(...values);
  const span = Math.max(...values) - low || 1;
  const points = values
    .map(
      (value, index) =>
        `${(index / (values.length - 1)) * 100},${24 - ((value - low) / span) * 22}`,
    )
    .join(" ");
  return (
    <svg viewBox="0 0 100 25" preserveAspectRatio="none" className="h-6 w-full" aria-hidden>
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
        className="text-info"
      />
    </svg>
  );
}

/**
 * The values a bot wrote as lines instead of code: text, a progress bar, or a small chart. They are
 * data, not code, so they need no page of their own and can link to threads.
 */
export function CardLines(props: {
  lines: readonly CardLine[];
  markdown: Omit<ComponentProps<typeof ChatMarkdown>, "text">;
}) {
  const gt = useGT();
  return (
    <dl className="grid grid-cols-[fit-content(45%)_1fr] gap-x-4 gap-y-1.5 py-1.5">
      {props.lines.map(({ key, value, updated }) => {
        const progress = progressOf(value);
        return (
          <div
            key={key}
            className="col-span-2 grid grid-cols-subgrid"
            {...partProps(`part:${key}`)}
          >
            <dt className="text-muted-foreground text-xs leading-5 wrap-anywhere">
              {key}
              {updated ? (
                <span
                  aria-label={gt`Updated`}
                  className="ms-1.5 inline-block size-1.5 rounded-full bg-info align-middle"
                />
              ) : null}
            </dt>
            <dd className="min-w-0">
              {progress !== null ? (
                <div className="flex items-center gap-2 leading-5">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${Math.min(100, Math.max(0, progress * 100))}%` }}
                    />
                  </div>
                  <span className="shrink-0 font-mono text-xs">{value}</span>
                </div>
              ) : SERIES.test(value) ? (
                <Spark values={value.split(",").map(Number)} />
              ) : (
                <ChatMarkdown text={value} {...props.markdown} />
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
