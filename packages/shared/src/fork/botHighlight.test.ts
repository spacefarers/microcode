import { describe, expect, it } from "vite-plus/test";

import { botHighlight } from "./botHighlight.ts";

describe("botHighlight", () => {
  it("reads the label however the bot formats it", () => {
    expect(botHighlight("**Result:** Together is faster.")).toEqual({
      kind: "result",
      body: "Together is faster.",
    });
    expect(botHighlight("**Question**: Ship it?")).toEqual({ kind: "question", body: "Ship it?" });
    expect(botHighlight("## Result:\n\n- p50 120ms")).toEqual({
      kind: "result",
      body: "- p50 120ms",
    });
  });

  it("leaves other messages alone", () => {
    expect(botHighlight("I started a thread: [Compare](t3://x).")).toBeNull();
    expect(botHighlight("Results are in the thread.")).toBeNull();
    expect(botHighlight("The result: fine.")).toBeNull();
  });
});
