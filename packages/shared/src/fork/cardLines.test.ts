import { expect, it } from "vite-plus/test";

import { cardLines } from "./cardLines.ts";

const reply = (...lines: string[]) => ({
  role: "assistant",
  text: `Done.\n\n\`\`\`board\n${lines.join("\n")}\n\`\`\``,
});

it("keeps each line at its last value until it is blank", () => {
  const messages = [
    reply("status: building", "owner: Ann", "ci: 3/10", "comment-stays: 60"),
    { role: "user", text: "```board\nstatus: hacked\n```" },
    reply("status: live", "owner:"),
  ];
  expect(cardLines(messages)).toEqual([
    { key: "status", value: "live" },
    { key: "ci", value: "3/10" },
  ]);
});
