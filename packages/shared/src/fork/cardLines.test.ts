import { expect, it } from "vite-plus/test";

import { cardLines } from "./cardLines.ts";

const reply = (...lines: string[]) => ({
  role: "assistant",
  text: `Done.\n\n\`\`\`board\n${lines.join("\n")}\n\`\`\``,
});

it("keeps each line at its last value until it is blank or a piece of code has its name", () => {
  const messages = [
    reply("status: building", "owner: Ann", "ci: 3/10", "comment-stays: 60"),
    { role: "user", text: "```board\nstatus: hacked\n```" },
    reply("status: live", "owner:"),
  ];
  expect(cardLines(messages, new Set(["ci"]))).toEqual([
    { key: "status", value: "live", updated: true },
  ]);
  expect(cardLines(messages, new Set()).map(({ key }) => key)).toEqual(["status", "ci"]);
});
