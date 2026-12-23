/* oxlint-disable shadcn/no-unknown-classes, react/no-array-index-key -- there is no Tailwind in a piece's page, and blocks of text have no name of their own */
// Just the Markdown bots write in short answers. The app's own renderer would bring half the app along.
import type { ReactNode } from "react";

const INLINE =
  /`([^`]+)`|\*\*(.+?)\*\*|__(.+?)__|\*([^*\s][^*]*)\*|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>)]+)/g;

function inline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(INLINE)) {
    const [whole, code, bold, strong, italic, label, href, url] = match;
    if (match.index > end) parts.push(text.slice(end, match.index));
    end = match.index + whole.length;
    const key = match.index;
    if (code !== undefined) parts.push(<code key={key}>{code}</code>);
    else if (bold !== undefined || strong !== undefined)
      parts.push(<strong key={key}>{inline(bold ?? strong!)}</strong>);
    else if (italic !== undefined) parts.push(<em key={key}>{inline(italic)}</em>);
    else {
      const to = url ?? href!;
      const shown = label === undefined ? to : inline(label);
      // Links to threads and files mean something only to the app.
      parts.push(
        /^https?:/.test(to) ? (
          <a key={key} href={to}>
            {shown}
          </a>
        ) : (
          <span key={key}>{shown}</span>
        ),
      );
    }
  }
  return end < text.length ? [...parts, text.slice(end)] : parts;
}

const ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/;
const HEADING = /^#{1,6}\s+/;
const FENCE = /^\s*```/;
const QUOTE = /^\s*>\s?/;
const TABLE = /^\s*\|.*\|\s*$/;
const RULE = /^[\s|:-]+$/;
const cellsOf = (line: string) =>
  line
    .trim()
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());

/** The text cut into blocks, each with its lines. */
function blocksOf(text: string) {
  const blocks: {
    kind: "text" | "code" | "heading" | "list" | "quote" | "table";
    lines: string[];
  }[] = [];
  let open: (typeof blocks)[number] | null = null;
  for (const line of text.split("\n")) {
    if (open?.kind === "code") {
      if (FENCE.test(line)) open = null;
      else open.lines.push(line);
      continue;
    }
    const kind = FENCE.test(line)
      ? "code"
      : HEADING.test(line)
        ? "heading"
        : ITEM.test(line)
          ? "list"
          : QUOTE.test(line)
            ? "quote"
            : TABLE.test(line)
              ? "table"
              : "text";
    if (kind === "text" && line.trim() === "") open = null;
    else if (open !== null && open.kind === kind && kind !== "heading") open.lines.push(line);
    else blocks.push((open = { kind, lines: kind === "code" ? [] : [line] }));
  }
  return blocks;
}

/** Paragraphs, headings, lists, quotes, tables, code and links. */
export function Markdown({ text }: { text: string | null | undefined }) {
  return (
    <div className="b-text">
      {blocksOf(String(text ?? "")).map(({ kind, lines }, key) => {
        if (kind === "code") return <pre key={key}>{lines.join("\n")}</pre>;
        if (kind === "heading") return <h4 key={key}>{inline(lines[0]!.replace(HEADING, ""))}</h4>;
        if (kind === "text") return <p key={key}>{inline(lines.join(" "))}</p>;
        if (kind === "quote")
          return (
            <blockquote key={key}>
              <Markdown text={lines.map((line) => line.replace(QUOTE, "")).join("\n")} />
            </blockquote>
          );
        if (kind === "table") {
          const [names = "", ...rows] = lines.filter((line) => !RULE.test(line));
          return (
            <table key={key} className="b-table">
              <thead>
                <tr>
                  {cellsOf(names).map((cell, index) => (
                    <th key={index} className="b-quiet">
                      {inline(cell)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={index}>
                    {cellsOf(row).map((cell, column) => (
                      <td key={column}>{inline(cell)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          );
        }
        const List = /^\s*\d/.test(lines[0]!) ? "ol" : "ul";
        return (
          <List key={key}>
            {lines.map((item, index) => (
              <li key={index}>{inline(item.replace(ITEM, ""))}</li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
