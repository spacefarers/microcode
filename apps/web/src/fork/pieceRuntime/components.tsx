/* oxlint-disable shadcn/no-unknown-classes -- there is no Tailwind in a piece's page, only the rules below */
// The ready-made parts of a piece. They run in its page, without the app's own components or its
// Tailwind, so they bring their few rules along and take their colors from the theme's variables.
import { isValidElement, type ReactNode } from "react";

import { keysFrom, placeKey } from "./names";

/** Tones a bot names instead of colors. */
const TONES = {
  ok: "--success",
  busy: "--info",
  warn: "--warning",
  bad: "--destructive",
  off: "--muted-foreground",
} as const;
export type Tone = keyof typeof TONES;
const colorOf = (tone: Tone | undefined, otherwise: string) =>
  `var(${(tone && TONES[tone]) ?? otherwise})`;

export const COMPONENT_CSS = `
.b-wrong{color:var(--warning);font-size:12px;margin:0;overflow-wrap:anywhere}
.b-text{overflow-wrap:anywhere}
.b-text>*{margin:0 0 8px}
.b-text>:last-child{margin-bottom:0}
.b-text h4{font-size:inherit}
.b-text blockquote{border-inline-start:2px solid var(--border);padding-inline-start:10px;color:var(--muted-foreground)}
.b-text :is(ul,ol){padding-inline-start:18px}
.b-text pre{white-space:pre-wrap;padding:8px;border-radius:6px;background:var(--muted)}
.b-text code{font-size:.92em}
.b-text a{color:inherit}
.b-quiet{color:var(--muted-foreground);font-size:12px}
.b-num{font-variant-numeric:tabular-nums}
.b-stat strong{font-size:28px;line-height:1.2;font-weight:600}
.b-stat small{font-size:14px;margin-inline-start:4px;color:var(--muted-foreground)}
.b-head{display:flex;justify-content:space-between;gap:12px;margin-bottom:4px}
.b-track{height:6px;border-radius:3px;background:var(--muted);overflow:hidden}
.b-track div{height:100%;border-radius:3px;transition:width .4s}
.b-chart svg{display:block;width:100%;overflow:visible}
.b-names{display:flex;flex-wrap:wrap;gap:2px 12px;margin-top:4px}
.b-names i{display:inline-block;box-sizing:border-box;width:8px;height:8px;border-radius:50%;margin-inline-end:4px}
.b-table{width:100%;border-collapse:collapse;font-size:13px}
.b-table th{font-weight:400;text-align:start}
.b-table :is(th,td){padding:4px 12px 4px 0;border-bottom:1px solid var(--border)}
.b-table a,.b-list a{color:inherit}
.b-list{display:grid;gap:6px;font-size:13px}
.b-list>div{display:flex;align-items:baseline;gap:8px}
.b-list i{flex:none;width:8px;height:8px;border-radius:50%}
.b-list b{flex:1;font-weight:inherit;overflow-wrap:anywhere}
`;

const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)$/;
/** A value as a person reads it: a moment in their own time, a number with their separators. */
function shown(value: unknown): ReactNode {
  if (value === null || value === undefined) return "–";
  if (isValidElement(value)) return value;
  if (Array.isArray(value)) {
    if (value.some(isValidElement)) return value as ReactNode;
    return value.every((entry) => entry === null || typeof entry !== "object")
      ? value.join(", ")
      : JSON.stringify(value);
  }
  const moment = value instanceof Date ? value : null;
  if (moment || (typeof value === "string" && TIME.test(value))) {
    const at = moment ?? new Date(value as string);
    if (!Number.isNaN(at.getTime()))
      return at.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
  }
  if (typeof value === "number")
    return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function Link({ url, children }: { url?: unknown; children: ReactNode }) {
  return typeof url === "string" && /^https?:\/\//.test(url) ? (
    <a href={url}>{children}</a>
  ) : (
    children
  );
}

export function Stat({ label, value, unit }: { label?: ReactNode; value: unknown; unit?: string }) {
  return (
    <div className="b-stat">
      <div className="b-quiet">{label}</div>
      <strong className="b-num">{shown(value)}</strong>
      {unit ? <small>{unit}</small> : null}
    </div>
  );
}

export function Progress(props: { label?: ReactNode; value: unknown; max?: number; tone?: Tone }) {
  const part = numberOf(props.value) / (props.max ?? 100);
  const has = Number.isFinite(part);
  const share = has ? Math.min(1, Math.max(0, part)) : 0;
  return (
    <div>
      <div className="b-head b-quiet">
        <span>{props.label}</span>
        <span className="b-num">{has ? `${Math.round(share * 100)}%` : "–"}</span>
      </div>
      <div className="b-track">
        <div style={{ width: `${share * 100}%`, background: colorOf(props.tone, "--primary") }} />
      </div>
    </div>
  );
}

const isRow = (point: unknown): point is Record<string, unknown> =>
  point !== null && typeof point === "object" && !Array.isArray(point);
/** A number, or text that is one. */
const numberOf = (value: unknown): number =>
  value === null || value === undefined || typeof value === "object" || String(value).trim() === ""
    ? NaN
    : Number(value);
/** Keys of a row that say where a point stands, and not what it is. */
const PLACE = /^(?:at|t|x|i|index|time|timestamp|date|ts)$/i;

interface Line {
  readonly name: string;
  /** NaN where the line has no point. */
  readonly points: readonly number[];
}
/** The lines in whatever shape a bot has its data in: numbers, points, rows of several, or series. */
function linesOf(values: readonly unknown[]): readonly Line[] {
  const rows = values.filter(isRow);
  if (rows.length === 0) return [{ name: "", points: values.map(numberOf) }];
  const series = rows.flatMap((row) => {
    const points = row.values ?? row.data;
    return Array.isArray(points)
      ? [
          {
            name: String(row.label ?? row.name ?? ""),
            points: points.map((point) => numberOf(isRow(point) ? point.value : point)),
          },
        ]
      : [];
  });
  if (series.length > 0) return series;
  if (rows.some((row) => "value" in row))
    return [
      { name: "", points: values.map((point) => numberOf(isRow(point) ? point.value : point)) },
    ];
  const names = [...new Set(rows.flatMap((row) => Object.keys(row)))].filter(
    (name) => !PLACE.test(name) && rows.some((row) => Number.isFinite(numberOf(row[name]))),
  );
  return names.map((name) => ({
    name,
    points: values.map((row) => numberOf(isRow(row) ? row[name] : row)),
  }));
}
const LINE_COLORS = 6;

export function Chart(props: {
  label?: ReactNode;
  /** Numbers, or for several lines a row for each moment with a number for each line. */
  values: readonly unknown[];
  type?: "line" | "bar";
  /** Fixed ends of the scale, so several charts compare. */
  min?: number;
  max?: number;
  height?: number;
  tone?: Tone;
}) {
  const { type, height = 72 } = props;
  const values = Array.isArray(props.values) ? props.values : [];
  const lines = linesOf(values);
  const numbers = lines.flatMap(({ points }) => points.filter(Number.isFinite));
  // An empty chart would only say that all is well.
  if (values.length > 0 && numbers.length === 0)
    throw new Error(
      `Chart found no numbers in \`values\`. It takes numbers, or rows such as { a: 1, b: 2 } for several lines, not ${JSON.stringify(values[0])?.slice(0, 80)}.`,
    );
  const least = Math.min(...numbers);
  const most = Math.max(...numbers);
  const low = props.min ?? (type === "bar" ? Math.min(0, least) : least);
  const high = props.max ?? (type === "bar" ? Math.max(0, most) : most);
  const y = (value: number) =>
    38 - ((Math.min(high, Math.max(low, value)) - low) / (high - low || 1)) * 36;
  const colorAt = (index: number) =>
    lines.length === 1
      ? colorOf(props.tone, "--chart-1")
      : `var(--chart-${(index % LINE_COLORS) + 1})`;
  const keys = keysFrom(lines.map(({ name }) => name));
  return (
    <div className="b-chart">
      <div className="b-head b-quiet">
        <span>{props.label}</span>
        <span className="b-num">
          {numbers.length === 0 ? (
            "–"
          ) : least === most ? (
            shown(least)
          ) : (
            <>
              {shown(least)} – {shown(most)}
            </>
          )}
        </span>
      </div>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" style={{ height }}>
        {lines.map(({ points }, line) => {
          const width = 100 / (points.length || 1);
          return type === "bar" ? (
            <g key={keys[line]}>
              {points.map((value, index) =>
                Number.isFinite(value) ? (
                  <rect
                    key={placeKey(index)}
                    x={(index + 0.1 + (line * 0.8) / lines.length) * width}
                    width={(width * 0.8) / lines.length}
                    y={Math.min(y(value), y(0))}
                    height={Math.max(0.5, Math.abs(y(0) - y(value)))}
                    fill={colorAt(line)}
                  />
                ) : null,
              )}
            </g>
          ) : (
            <polyline
              key={keys[line]}
              // One value is a line too, across all of it.
              points={(points.length === 1 ? [points[0]!, points[0]!] : points)
                .flatMap((value, index) =>
                  Number.isFinite(value)
                    ? [`${(index / Math.max(1, points.length - 1)) * 100},${y(value)}`]
                    : [],
                )
                .join(" ")}
              fill="none"
              stroke={colorAt(line)}
              strokeWidth={1.75}
              strokeLinejoin="round"
              // The colors start over by then.
              strokeDasharray={line >= LINE_COLORS ? "3 3" : undefined}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
      </svg>
      {lines.length > 1 ? (
        <div className="b-names b-quiet">
          {lines.map(({ name }, line) => (
            <span key={keys[line]}>
              <i
                style={
                  line >= LINE_COLORS
                    ? { border: `2px dotted ${colorAt(line)}` }
                    : { background: colorAt(line) }
                }
              />
              {name}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

type Row = Record<string, unknown>;
export function Table(props: {
  rows: readonly Row[];
  columns?: ReadonlyArray<string | { key: string; label?: ReactNode }>;
}) {
  const rows = Array.isArray(props.rows) ? (props.rows as readonly Row[]) : [];
  const names =
    props.columns ??
    [...new Set(rows.flatMap((row) => Object.keys(row ?? {})))].filter((key) => key !== "url");
  const columns = names.map((name) =>
    typeof name === "string" ? { key: name, label: name } : name,
  );
  // What a row is called stands first in it, so a comment stays with it when the rows change places.
  const keys = keysFrom(rows.map((row) => row?.[columns[0]?.key ?? ""]));
  return (
    <table className="b-table">
      <thead>
        <tr>
          {columns.map(({ key, label }, column) => (
            <th key={placeKey(column)} className="b-quiet">
              {label ?? key}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={keys[index]}>
            {columns.map(({ key }, column) => (
              <td key={placeKey(column)} className="b-num">
                {column === 0 ? <Link url={row?.url}>{shown(row?.[key])}</Link> : shown(row?.[key])}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function StatusList({
  items,
}: {
  items: ReadonlyArray<{ label: ReactNode; tone?: Tone; detail?: unknown; url?: string }>;
}) {
  const all = Array.isArray(items) ? items : [];
  const keys = keysFrom(all.map(({ label }) => label));
  return (
    <div className="b-list">
      {all.map((item, index) => (
        <div key={keys[index]}>
          <i style={{ background: colorOf(item.tone, "--muted-foreground") }} />
          <b>
            <Link url={item.url}>{shown(item.label)}</Link>
          </b>
          {item.detail === undefined || item.detail === null ? null : (
            <span className="b-quiet">{shown(item.detail)}</span>
          )}
        </div>
      ))}
    </div>
  );
}
