// To add a helper, add an entry below: the tool's description tells bots its `use`.
// `draw` runs in the page's sandbox and reuses what it drew, so new values change in place:
// `ui.part(el, tag, name)` finds or makes a child, `ui.rows(el, tag, count)` keeps that many.
export interface PieceHelper {
  /** Called as `board.<name>(el, props)`. */
  readonly name: string;
  /** The call, as a bot writes it. */
  readonly use: string;
  /** Rules under `.b-<name>`, the class of the element it draws into. */
  readonly css: string;
  /** The body of `(el, props, ui) => {}`. */
  readonly draw: string;
}

/** Tones a bot can name instead of colors. */
export const PIECE_TONES = {
  ok: "--success",
  busy: "--info",
  warn: "--warning",
  bad: "--destructive",
  off: "--muted-foreground",
} as const;

export const PIECE_HELPERS: readonly PieceHelper[] = [
  {
    name: "number",
    use: "board.number(el, { label, value, unit })",
    css: `.b-number [data-b=label]{color:var(--muted-foreground);font-size:12px}.b-number [data-b=value]{font-size:28px;line-height:1.2;font-weight:600;font-variant-numeric:tabular-nums}.b-number [data-b=unit]{color:var(--muted-foreground);font-size:14px;font-weight:400;margin-inline-start:4px}`,
    draw: String.raw`
      ui.part(el, "div", "label").textContent = ui.text(props.label ?? "");
      const line = ui.part(el, "div", "line");
      ui.part(line, "span", "value").textContent = ui.text(props.value);
      ui.part(line, "span", "unit").textContent = props.unit ?? "";`,
  },
  {
    name: "progress",
    use: "board.progress(el, { label, value, max: 100, tone })",
    css: `.b-progress{display:grid;grid-template-columns:1fr auto;gap:4px 12px;font-size:12px}.b-progress [data-b=label]{color:var(--muted-foreground)}.b-progress [data-b=share]{font-variant-numeric:tabular-nums}.b-progress [data-b=track]{grid-column:1/-1;height:6px;border-radius:3px;background:var(--muted);overflow:hidden}.b-progress [data-b=bar]{height:100%;border-radius:3px;transition:width .4s}`,
    draw: String.raw`
      const share = Math.min(1, Math.max(0, Number(props.value) / Number(props.max ?? 100))) || 0;
      ui.part(el, "span", "label").textContent = ui.text(props.label ?? "");
      ui.part(el, "span", "share").textContent = props.value == null ? "–" : Math.round(share * 100) + "%";
      const bar = ui.part(ui.part(el, "div", "track"), "div", "bar");
      bar.style.width = share * 100 + "%";
      bar.style.background = ui.tone(props.tone, "--primary");`,
  },
  {
    name: "chart",
    use: 'board.chart(el, { label, values, type: "line" or "bar" })',
    css: `.b-chart{font-size:12px}.b-chart [data-b=label]{color:var(--muted-foreground);margin-bottom:4px}.b-chart svg{display:block;width:100%;height:72px;overflow:visible}.b-chart [data-b=range]{display:flex;justify-content:space-between;color:var(--muted-foreground);font-variant-numeric:tabular-nums}`,
    draw: String.raw`
      const values = (Array.isArray(props.values) ? props.values : []).map((point) => point?.value ?? point)
        .filter((value) => value != null && String(value).trim() !== "").map(Number).filter(Number.isFinite);
      ui.part(el, "div", "label").textContent = ui.text(props.label ?? "");
      const svg = ui.part(el, "svg", "plot");
      svg.setAttribute("viewBox", "0 0 100 40");
      svg.setAttribute("preserveAspectRatio", "none");
      const bars = props.type === "bar";
      const low = Math.min(bars ? 0 : Infinity, ...values);
      const high = Math.max(bars ? 0 : -Infinity, ...values);
      const y = (value) => 38 - ((value - low) / (high - low || 1)) * 36;
      const shapes = ui.rows(svg, bars ? "rect" : "polyline", bars ? values.length : 1);
      if (bars) shapes.forEach((bar, i) => {
        const top = Math.min(y(values[i]), y(0));
        const width = 100 / values.length;
        ui.set(bar, { x: i * width + width * 0.1, y: top, width: width * 0.8, height: Math.max(0.5, Math.abs(y(0) - y(values[i]))), fill: "var(--primary)" });
      });
      else ui.set(shapes[0], {
        points: values.map((value, i) => (values.length > 1 ? (i / (values.length - 1)) * 100 : 50) + "," + y(value)).join(" "),
        fill: "none", stroke: "var(--primary)", "stroke-width": 1.75, "vector-effect": "non-scaling-stroke", "stroke-linejoin": "round",
      });
      const range = ui.part(el, "div", "range");
      ui.part(range, "span", "low").textContent = values.length ? ui.text(low) : "–";
      ui.part(range, "span", "high").textContent = values.length ? ui.text(high) : "";`,
  },
  {
    name: "table",
    use: "board.table(el, { rows, columns: [key] }) (a row's url links it)",
    css: `.b-table table{width:100%;border-collapse:collapse;font-size:13px}.b-table th{color:var(--muted-foreground);font-weight:400;font-size:12px;text-align:start}.b-table :is(th,td){padding:4px 12px 4px 0;border-bottom:1px solid var(--border);font-variant-numeric:tabular-nums}.b-table a{color:inherit}`,
    draw: String.raw`
      const rows = Array.isArray(props) ? props : Array.isArray(props.rows) ? props.rows : [];
      const columns = Array.isArray(props.columns) ? props.columns
        : [...new Set(rows.flatMap((row) => Object.keys(row ?? {})))];
      const table = ui.part(el, "table", "table");
      const head = ui.part(ui.part(table, "thead", "head"), "tr", "names");
      ui.rows(head, "th", columns.length).forEach((cell, i) => { cell.textContent = columns[i]; });
      ui.rows(ui.part(table, "tbody", "body"), "tr", rows.length).forEach((line, r) => {
        ui.rows(line, "td", columns.length).forEach((cell, i) => {
          const value = ui.text(rows[r]?.[columns[i]]);
          if (i === 0) ui.link(ui.part(cell, "a", "link"), value, rows[r]?.url); else cell.textContent = value;
        });
      });`,
  },
  {
    name: "status",
    use: "board.status(el, [{ label, tone, detail, url }])",
    css: `.b-status{display:grid;gap:6px;font-size:13px}.b-status [data-b=item]{display:flex;align-items:baseline;gap:8px}.b-status [data-b=dot]{flex:none;width:8px;height:8px;border-radius:50%}.b-status [data-b=label]{flex:1;overflow-wrap:anywhere;color:inherit;text-decoration:none}.b-status a[href]:hover{text-decoration:underline}.b-status [data-b=detail]{color:var(--muted-foreground);font-size:12px;text-align:end}`,
    draw: String.raw`
      const items = Array.isArray(props) ? props : Array.isArray(props.items) ? props.items : [props];
      ui.rows(el, "div", items.length, "item").forEach((line, i) => {
        const item = items[i] ?? {};
        ui.part(line, "span", "dot").style.background = ui.tone(item.tone, "--muted-foreground");
        ui.link(ui.part(line, "a", "label"), ui.text(item.label), item.url);
        ui.part(line, "span", "detail").textContent = item.detail == null ? "" : ui.text(item.detail);
      });`,
  },
];

/** The helpers as a bot reads about them. */
export const PIECE_HELPER_GUIDE = `${PIECE_HELPERS.map(({ use }) => `\`${use}\``).join(", ")}; tones: ${Object.keys(PIECE_TONES).join(", ")}`;
