import { expect, it } from "vite-plus/test";

import { botMove, botMoveTargets } from "./botMoves.ts";
import { botGroup, launchedByBot, listBots } from "./threadBots.ts";

const thread = (
  id: string,
  group: ReturnType<typeof botGroup> = null,
  environmentId = "env-a",
) => ({
  id,
  environmentId,
  group,
  createdAt: `2026-04-10T10:00:0${id.length}.000Z`,
  archivedAt: null,
  settledOverride: null,
});

const alpha = botGroup("Alpha")!;
const bravo = botGroup("Bravo")!;
const rows = [
  thread("a"),
  thread("bb", { ...launchedByBot(alpha) }),
  thread("ccc", bravo),
  thread("dddd", alpha),
  thread("eeeee", null, "env-b"),
];
const bots = listBots(rows);
const bot = (name: string) => bots.find((listed) => listed.group.name === name)!;
const row = (id: string) => rows.find((listed) => listed.id === id)!;

it("moves threads under, between and out of bots, sending the bot's own group", () => {
  expect(botMove(row("a"), bot("Bravo"), bots)).toEqual({ kind: "move", group: bravo });
  expect(botMove(row("bb"), bot("Bravo"), bots)).toEqual({ kind: "move", group: bravo });
  expect(botMove(row("bb"), null, bots)).toEqual({ kind: "move", group: null });
  expect(botMove(row("bb"), bot("Alpha"), bots)).toEqual({ kind: "none" });
  expect(botMove(row("a"), null, bots)).toEqual({ kind: "none" });
});

it("refuses a bot's own conversation and a thread on another machine", () => {
  expect(botMove(row("ccc"), bot("Alpha"), bots)).toEqual({
    kind: "refused",
    reason: "own-conversation",
  });
  expect(botMove(row("eeeee"), bot("Alpha"), bots)).toEqual({
    kind: "refused",
    reason: "other-machine",
  });
  expect(botMoveTargets(row("bb"), bots).map(({ group }) => group.name)).toEqual(["Bravo"]);
  expect(botMoveTargets(row("eeeee"), bots)).toEqual([]);
});
