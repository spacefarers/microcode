/**
 * What a bot's section shows until the bot writes something. It is code like any the bot could write,
 * on the same library and in the same kind of page, and the bot can take it as a start.
 */
export const DEFAULT_SECTION = `import { Markdown, openThread, useBot } from "board";

// The start of something long, so the section stays small while its bot is at work.
const START = { display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 5, maxHeight: "9em", overflow: "hidden" };
const STEPS = { completed: "✓", running: "●", pending: "○" };
const COLORS = {
  working: "var(--primary)",
  waiting: "var(--warning)",
  failed: "var(--destructive)",
  done: "var(--muted-foreground)",
};

export default function Section() {
  const bot = useBot();
  // Long answers read better wide.
  const isLong = (bot.answer ?? "").length > 900;
  return (
    <div style={{ display: "grid", gap: 14, width: isLong ? 640 : undefined }}>
      {bot.answer && bot.status !== "failed" ? null : (
        <div style={{ display: "flex", gap: 8, alignItems: "baseline", color: "var(--muted-foreground)" }}>
          <span style={{ flex: "none", width: 8, height: 8, borderRadius: 4, background: COLORS[bot.status] }} />
          <span style={{ overflowWrap: "anywhere" }}>{bot.error ? bot.label + ": " + bot.error : bot.label}</span>
        </div>
      )}
      {bot.answer || !bot.asked ? null : (
        <div title={bot.asked} style={START}>
          <Markdown text={bot.asked} />
        </div>
      )}
      {bot.saying ? <div title={bot.saying} style={START}><Markdown text={bot.saying} /></div> : null}
      {bot.steps.length === 0 ? null : (
        <div style={{ display: "grid", gap: 4, fontSize: 13 }}>
          {bot.steps.map((step, index) => (
            <div key={index} style={{ display: "flex", gap: 8, color: step.status === "running" ? undefined : "var(--muted-foreground)" }}>
              <span style={{ flex: "none", width: 12 }}>{STEPS[step.status]}</span>
              <span style={{ overflowWrap: "anywhere" }}>{step.text}</span>
            </div>
          ))}
        </div>
      )}
      {bot.values.length === 0 ? null : (
        <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 16px" }}>
          {bot.values.map(({ name, value }) => (
            <div key={name} id={name} style={{ display: "contents" }}>
              <dt style={{ color: "var(--muted-foreground)" }}>{name}</dt>
              <dd style={{ margin: 0 }}><Markdown text={value} /></dd>
            </div>
          ))}
        </dl>
      )}
      {bot.answer ? <Markdown text={bot.answer} /> : null}
      {bot.threads.length === 0 ? null : (
        <div style={{ display: "grid", gap: 6, fontSize: 13 }}>
          {bot.threads.map((thread) => (
            <button
              key={thread.id}
              id={"thread:" + thread.id}
              onClick={() => openThread(thread.id)}
              style={{ all: "unset", cursor: "pointer", display: "flex", gap: 8, alignItems: "baseline" }}
            >
              <span style={{ flex: "none", width: 8, height: 8, borderRadius: 4, background: COLORS[thread.status] }} />
              <span style={{ flex: 1, overflowWrap: "anywhere" }}>{thread.title}</span>
              <span style={{ color: "var(--muted-foreground)", fontSize: 12 }}>{thread.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
`;
