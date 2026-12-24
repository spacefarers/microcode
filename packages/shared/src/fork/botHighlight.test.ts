import { describe, expect, it } from "vite-plus/test";

import { botHighlight } from "./botHighlight.ts";

describe("botHighlight", () => {
  it("reads the label however the bot formats it", () => {
    expect(botHighlight("**Result:** Together is faster.")).toEqual({
      kind: "result",
      body: "Together is faster.",
    });
    expect(botHighlight("**Question**: Ship it?")).toEqual({ kind: "question", body: "Ship it?" });
    expect(botHighlight("Result: **Oslo** is north.")?.body).toBe("**Oslo** is north.");
    expect(botHighlight("**Result: all of it**")?.body).toBe("**all of it**");
    expect(botHighlight("## Result:\n\n- p50 120ms")).toEqual({
      kind: "result",
      body: "- p50 120ms",
    });
  });

  it("shows a question buried in a result or a status line as one", () => {
    expect(botHighlight("Result: p50 is 120ms.\n\nShould I ship it to prod?")?.kind).toBe(
      "question",
    );
    expect(
      botHighlight("Result: done.\n\n**Question:** keep the old row as a fallback.")?.kind,
    ).toBe("question");
    expect(botHighlight("I started [Bench](t3://x). Want me to also run evals?**")?.kind).toBe(
      "question",
    );
  });

  it("leaves other messages alone", () => {
    expect(botHighlight("I started a thread: [Compare](t3://x).")).toBeNull();
    expect(botHighlight("Results are in the thread.")).toBeNull();
    expect(botHighlight("The result: fine.")).toBeNull();
    expect(botHighlight('Result: it asked "why?" and fixed it.\n\nAll green.')?.kind).toBe(
      "result",
    );
    expect(botHighlight("Result: run this:\n\n```\nls?\n```")?.kind).toBe("result");
  });

  it("treats a turn's last reply as a result even without the label", () => {
    const answer = "Yes. That's the direct-URL change, live since 6:48 PM PT.";
    expect(botHighlight(answer, true)).toEqual({ kind: "result", body: answer });
    expect(botHighlight(answer)).toBeNull();
  });
});
