import type { TimestampFormat } from "@t3tools/contracts/settings";
import { part, plural, type useGT } from "gt-react";

/** A time today, a date before: for lists where the day is enough. */
export function shortWhen(iso: string, timestampFormat: TimestampFormat): string {
  const date = new Date(iso);
  const isToday = date.toDateString() === new Date().toDateString();
  return new Intl.DateTimeFormat(
    undefined,
    isToday
      ? {
          hour: "numeric",
          minute: "2-digit",
          ...(timestampFormat === "locale" ? {} : { hour12: timestampFormat === "12-hour" }),
        }
      : { month: "short", day: "numeric" },
  ).format(date);
}

const HOUR_MS = 3_600_000;

/** How long after its ask something came: "7 hours later". */
export function relativeDurationLabel(gt: ReturnType<typeof useGT>, ms: number): string {
  const hours = Math.round(ms / HOUR_MS);
  if (hours < 24)
    return gt`${plural(
      { count: Math.max(1, hours) },
      { one: part`1 hour later`, other: part`${{ count: Math.max(1, hours) }} hours later` },
    )}`;
  const days = Math.round(hours / 24);
  return gt`${plural(
    { count: days },
    { one: part`1 day later`, other: part`${{ count: days }} days later` },
  )}`;
}
