// To add a ready-made piece, add an entry below: the tool's description tells bots its `use`.
// `draw` runs in the widget's sandbox with each new data and reuses what it drew, so changes animate:
// `ui.part(el, tag, name)` finds or makes a child, `ui.rows(el, tag, count)` keeps that many.
export interface WidgetComponent {
  readonly tag: string;
  /** Its attributes, as a bot writes them. */
  readonly use: string;
  readonly css: string;
  /** The body of `(el, props, ui) => {}`. */
  readonly draw: string;
}

/** Tones a bot can name instead of colors. */
export const WIDGET_TONES = {
  ok: "--success",
  busy: "--info",
  warn: "--warning",
  bad: "--destructive",
  off: "--muted-foreground",
} as const;

export const WIDGET_COMPONENTS: readonly WidgetComponent[] = [
  {
    tag: "w-number",
    use: `<w-number label="" value="" unit=""></w-number>`,
    css: `w-number{display:block}w-number [data-w=label]{color:var(--muted-foreground);font-size:12px}w-number [data-w=value]{font-size:28px;line-height:1.2;font-weight:600;font-variant-numeric:tabular-nums}w-number [data-w=unit]{color:var(--muted-foreground);font-size:14px;font-weight:400;margin-inline-start:4px}`,
    draw: String.raw`
      ui.part(el, "div", "label").textContent = ui.text(props.label ?? "");
      const line = ui.part(el, "div", "line");
      ui.part(line, "span", "value").textContent = ui.text(props.value);
      ui.part(line, "span", "unit").textContent = props.unit ?? "";`,
  },
  {
    tag: "w-progress",
    use: `<w-progress label="" value="" max="100" tone=""></w-progress>`,
    css: `w-progress{display:grid;grid-template-columns:1fr auto;gap:4px 12px;font-size:12px}w-progress [data-w=label]{color:var(--muted-foreground)}w-progress [data-w=share]{font-variant-numeric:tabular-nums}w-progress [data-w=track]{grid-column:1/-1;height:6px;border-radius:3px;background:var(--muted);overflow:hidden}w-progress [data-w=bar]{height:100%;border-radius:3px;transition:width .4s}`,
    draw: String.raw`
      const share = Math.min(1, Math.max(0, Number(props.value) / Number(props.max ?? 100))) || 0;
      ui.part(el, "span", "label").textContent = ui.text(props.label ?? "");
      ui.part(el, "span", "share").textContent = props.value == null ? "–" : Math.round(share * 100) + "%";
      const bar = ui.part(ui.part(el, "div", "track"), "div", "bar");
      bar.style.width = share * 100 + "%";
      bar.style.background = ui.tone(props.tone, "--primary");`,
  },
  {
    tag: "w-chart",
    use: `<w-chart label="" values="{{numbers}}" type="line|bar"></w-chart>`,
    css: `w-chart{display:block;font-size:12px}w-chart [data-w=label]{color:var(--muted-foreground);margin-bottom:4px}w-chart svg{display:block;width:100%;height:72px;overflow:visible}w-chart [data-w=range]{display:flex;justify-content:space-between;color:var(--muted-foreground);font-variant-numeric:tabular-nums}`,
    draw: String.raw`
      const values = (Array.isArray(props.values) ? props.values : String(props.values ?? "").split(","))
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
    tag: "w-table",
    use: `<w-table rows="{{objects}}" columns="key,key"></w-table> (a row's url links it)`,
    css: `w-table{display:block}w-table table{width:100%;border-collapse:collapse;font-size:13px}w-table th{color:var(--muted-foreground);font-weight:400;font-size:12px;text-align:start}w-table :is(th,td){padding:4px 12px 4px 0;border-bottom:1px solid var(--border);font-variant-numeric:tabular-nums}w-table a{color:inherit}`,
    draw: String.raw`
      const rows = Array.isArray(props.rows) ? props.rows : [];
      const columns = props.columns ? String(props.columns).split(",").map((name) => name.trim())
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
    tag: "w-status",
    use: `<w-status label="" tone="" detail="" url=""></w-status>, or items="{{array of those}}"`,
    css: `w-status{display:grid;gap:6px;font-size:13px}w-status [data-w=item]{display:flex;align-items:baseline;gap:8px}w-status [data-w=dot]{flex:none;width:8px;height:8px;border-radius:50%}w-status [data-w=label]{flex:1;overflow-wrap:anywhere;color:inherit;text-decoration:none}w-status a[href]:hover{text-decoration:underline}w-status [data-w=detail]{color:var(--muted-foreground);font-size:12px;text-align:end}`,
    draw: String.raw`
      const items = Array.isArray(props.items) ? props.items : [props.items ?? props];
      ui.rows(el, "div", items.length, "item").forEach((line, i) => {
        const item = items[i] ?? {};
        ui.part(line, "span", "dot").style.background = ui.tone(item.tone, "--muted-foreground");
        ui.link(ui.part(line, "a", "label"), ui.text(item.label), item.url);
        ui.part(line, "span", "detail").textContent = item.detail == null ? "" : ui.text(item.detail);
      });`,
  },
];

/** The components as a bot reads about them. */
export const WIDGET_COMPONENT_GUIDE = `${WIDGET_COMPONENTS.map(({ use }) => use).join(" ")}; tones: ${Object.keys(WIDGET_TONES).join(", ")}`;
