import { describe, expect, it } from "vite-plus/test";
import { leftNotes, mergeNotes } from "./botNotes.ts";

describe("bot notes", () => {
  it("reads the bullets under the last Bot notes line, in the forms models write it", () => {
    const answer = [
      "Fixed the retry loop.",
      "",
      "**Bot notes:**",
      "- Retries live in `src/net/retry.ts`",
      "",
      "* Flaky test: `net.test.ts` needs `--sequential`",
      "Thanks!",
      "- not a note",
    ].join("\n");
    expect(leftNotes(answer)).toEqual([
      "Retries live in `src/net/retry.ts`",
      "Flaky test: `net.test.ts` needs `--sequential`",
    ]);
    expect(leftNotes("Done.\n\n## Bot notes: none")).toEqual([]);
    expect(leftNotes("Done.\nBot notes: auth tokens come from op")).toEqual([
      "auth tokens come from op",
    ]);
    expect(leftNotes("No notes section here.\n- a list")).toEqual([]);
  });

  it("adds each note once and drops the oldest past the cap", () => {
    const first = mergeNotes("", "Ops", ["Logs are in /var/log/app"], "Fix logs, 2026-12-01");
    expect(first).toContain("# Notes for Ops");
    expect(mergeNotes(first, "Ops", ["logs are in /var/log/app."], "Again, 2026-12-02")).toBe(
      first,
    );
    let notes = first;
    for (let index = 0; index < 40; index++)
      notes = mergeNotes(notes, "Ops", [`note ${index} ${"x".repeat(250)}`], `T${index}`);
    expect(notes.length).toBeLessThanOrEqual(6_001);
    expect(notes).toContain("# Notes for Ops");
    expect(notes).not.toContain("/var/log/app");
    expect(notes).toContain("note 39");
  });
});
