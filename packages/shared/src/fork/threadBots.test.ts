import { MessageId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { openQuestionOf } from "./botHighlight.ts";
import {
  asBotGroup,
  asPlainGroup,
  botGroup,
  botMain,
  botMenu,
  botParentChat,
  isHiddenPrimaryBot,
  launchedByBot,
  listBots,
  openBotQuestion,
  openBotQuestions,
  PRIMARY_BOT_NAME,
  withBotInstructions,
  withBotQuestions,
  withBotStampsOf,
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
    ["rename", "instructions", "notifications", "pin"],
    ["archive-finished", "archive"],
    ["to-group", "delete"],
  ]);
  expect(botMenu(bots[3]!, 0)[0]).toContain("unpin");
  expect(botMenu(bots[3]!, 0)[1]).toEqual(["unarchive"]);
  expect(botMenu(bots[2]!, 0, false)[0]).toContain("mark-read");
  expect(botMenu(bots[2]!, 0, true)[0]).toContain("mark-unread");

  const withInstructions = withBotInstructions(botGroup("Slack")!, "Answer Slack.");
  expect(asPlainGroup(withInstructions).bot).toBeUndefined();
  expect(asBotGroup(asPlainGroup(withInstructions))).toEqual(withInstructions);
});

it("keeps a bot's question open until the person replies, and off the threads it starts", () => {
  const group = { ...botGroup("Slack")!, askedAt: "2026-01-02T10:00:00.000Z" };
  expect(openBotQuestion({ group })).toBe(group.askedAt);
  expect(openBotQuestion({ group, latestUserAuthoredMessageAt: "2026-01-02T09:00:00.000Z" })).toBe(
    group.askedAt,
  );
  expect(
    openBotQuestion({ group, latestUserAuthoredMessageAt: "2026-01-02T10:05:00.000Z" }),
  ).toBeNull();
  expect(launchedByBot(group).askedAt).toBeUndefined();
});

it("keeps every listed question open whatever is said later, and only the server's stamps", () => {
  const asked = (at: string, text: string) => ({ at, messageId: MessageId.make(text), text });
  const logo = asked("2026-01-02T10:00:00.000Z", "Which logo?");
  const deploy = asked("2026-01-02T11:00:00.000Z", "Deploy?");
  const group = withBotQuestions(botGroup("Slack")!, [logo, deploy]);
  const later = { group, latestUserAuthoredMessageAt: "2026-01-02T12:00:00.000Z" };
  expect(openBotQuestions(later)).toEqual([logo, deploy]);
  expect(openQuestionOf(later, { id: "Which logo?", createdAt: logo.at })).toBe(logo);

  // As a plain group it waits on nobody, and as a bot again it still does.
  expect(openBotQuestion({ group: asPlainGroup(group) })).toBeNull();
  expect(openBotQuestions({ group: asBotGroup(asPlainGroup(group)) })).toEqual([logo, deploy]);

  const oneLeft = withBotQuestions(group, [logo]);
  expect(openBotQuestion({ group: oneLeft })).toBe(openBotQuestion({ group }));
  expect(openBotQuestions({ group: withBotQuestions(group, []) })).toEqual([]);
  expect(
    openQuestionOf({ group: withBotQuestions(group, []) }, { id: "Deploy?", createdAt: deploy.at }),
  ).toBeNull();

  const renamed = { ...botGroup("Slack bot")!, id: group.id };
  expect(withBotStampsOf(renamed, group)).toEqual({ ...group, name: "Slack bot" });
  expect(launchedByBot(group)).not.toHaveProperty("questions");
});

it("hides only the top-level bot when enabled, keeping launched threads and other bots", () => {
  const primary = botGroup(PRIMARY_BOT_NAME)!;
  const launched = launchedByBot(primary);
  const other = botGroup("Slack")!;
  expect(isHiddenPrimaryBot({ group: primary }, false)).toBe(false);
  expect(isHiddenPrimaryBot({ group: primary }, true)).toBe(true);
  expect(isHiddenPrimaryBot({ group: launched }, true)).toBe(false);
  expect(isHiddenPrimaryBot({ group: other }, true)).toBe(false);
  expect(isHiddenPrimaryBot({ group: { id: "plain", name: PRIMARY_BOT_NAME } }, true)).toBe(false);
});

it("finds a launched worker's owning bot chat only when loaded, live, and in the same environment", () => {
  const bot = botGroup("Eval Bot")!;
  const workerGroup = launchedByBot(bot);
  const mainOld = {
    id: "bot-1",
    environmentId: "env-a",
    createdAt: "2026-01-01",
    archivedAt: null,
    group: bot,
  };
  const mainNew = {
    id: "bot-2",
    environmentId: "env-a",
    createdAt: "2026-01-02",
    archivedAt: null,
    group: bot,
  };
  const worker = {
    id: "worker-1",
    environmentId: "env-a",
    createdAt: "2026-01-03",
    archivedAt: null,
    group: workerGroup,
  };
  const remoteMain = { ...mainOld, id: "bot-remote", environmentId: "env-b" };
  const archivedMain = { ...mainOld, id: "bot-archived", archivedAt: "2026-01-04" };
  const otherWorker = { ...worker, id: "worker-2", createdAt: "2026-01-01" };

  expect(botParentChat(worker, [mainNew, mainOld, worker, remoteMain])).toBe(mainOld);
  expect(botParentChat(mainOld, [mainOld, worker])).toBeUndefined();
  expect(botParentChat(worker, [worker, otherWorker])).toBeUndefined();
  expect(botParentChat(worker, [worker, remoteMain])).toBeUndefined();
  expect(botParentChat(worker, [worker, archivedMain])).toBeUndefined();
  expect(botParentChat({ ...worker, group: null }, [mainOld])).toBeUndefined();
});
