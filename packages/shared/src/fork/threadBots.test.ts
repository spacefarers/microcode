import { expect, it } from "vite-plus/test";

import {
  asBotGroup,
  asPlainGroup,
  botGroup,
  botMain,
  botMenu,
  launchedByBot,
  listBots,
  withBotInstructions,
} from "./threadBots.ts";

it("names one bot per name and lists its launched threads under the first", () => {
  expect(botGroup("Mini Michael (Slack)")).toEqual({
    id: "bot-mini-michael-slack",
    name: "Mini Michael (Slack)",
    bot: true,
  });
  expect(botGroup(" \n ")).toBeNull();
  expect(botGroup("日本")!.id).toMatch(/^[a-zA-Z0-9_-]+$/);
  expect(botGroup("日本")!.id).not.toBe(botGroup("中国")!.id);

  const thread = (id: string, createdAt: string, bot: string | null, settled = false) => ({
    id,
    createdAt,
    archivedAt: null,
    settledOverride: settled ? ("settled" as const) : null,
    group: bot === null ? { id: "plain", name: "Plain" } : botGroup(bot),
  });
  const bots = listBots([
    thread("newer", "2026-01-03", "Slack"),
    thread("plain", "2026-01-01", null),
    thread("main", "2026-01-01", "Slack", true),
    thread("done", "2026-01-02", "Slack", true),
    thread("alerts", "2026-01-02", "Alerts"),
  ]);
  expect(bots.map((bot) => [bot.group.name, bot.main.id, bot.others.map(({ id }) => id)])).toEqual([
    ["Alerts", "alerts", []],
    ["Slack", "main", ["newer"]],
  ]);
});

it("gives instructions to a bot's own conversation, never to a thread it launched", () => {
  const bot = withBotInstructions(botGroup("Slack")!, "  Answer Slack. ");
  expect(bot.instructions).toBe("Answer Slack.");
  expect(withBotInstructions(bot, " ")).toEqual(botGroup("Slack"));
  expect(launchedByBot(bot)).toEqual({ ...botGroup("Slack"), launched: true });

  const main = { createdAt: "2026-01-02", group: bot };
  const launched = { createdAt: "2026-01-01", group: launchedByBot(bot) };
  expect(botMain([launched, main])).toBe(main);
});

it("lists pinned bots first and archived bots last, and offers each action's reverse", () => {
  const bot = (name: string, pinnedAt: string | null, settled = false) => ({
    id: name,
    createdAt: "2026-01-01",
    archivedAt: null,
    pinnedAt,
    settledOverride: settled ? ("settled" as const) : null,
    group: botGroup(name),
  });
  const bots = listBots([
    bot("Archived", "2026-01-01", true),
    bot("Alerts", null),
    bot("Zeta", "2026-01-03"),
    bot("Slack", "2026-01-02"),
  ]);
  expect(bots.map(({ group }) => group.name)).toEqual(["Slack", "Zeta", "Alerts", "Archived"]);
  expect(botMenu(bots[2]!, 2)).toEqual([
    ["rename", "instructions", "pin"],
    ["archive-finished", "archive"],
    ["to-group", "delete"],
  ]);
  expect(botMenu(bots[3]!, 0)[0]).toContain("unpin");
  expect(botMenu(bots[3]!, 0)[1]).toEqual(["unarchive"]);

  const withInstructions = withBotInstructions(botGroup("Slack")!, "Answer Slack.");
  expect(asPlainGroup(withInstructions).bot).toBeUndefined();
  expect(asBotGroup(asPlainGroup(withInstructions))).toEqual(withInstructions);
});
