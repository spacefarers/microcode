import {
  type BotChatFields,
  MessageId,
  type OrchestrationV2TurnItem,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { botChat, botWork, flatBotChat, sentText, unsentAnswers, workByNewest } from "./botChat.ts";

const at = DateTime.makeUnsafe(0);
let ordinal = 0;
const item = (fields: object) =>
  ({
    id: TurnItemId.make(`item-${(ordinal += 1)}`),
    threadId: ThreadId.make("bot"),
    runId: RunId.make("run-1"),
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal,
    status: "completed",
    title: null,
    startedAt: at,
    completedAt: at,
    updatedAt: at,
    ...fields,
  }) as OrchestrationV2TurnItem;
const asks = (text: string, chat?: BotChatFields, inputIntent = "turn_start") =>
  item({
    type: "user_message",
    messageId: MessageId.make(`asked:${text}`),
    text,
    attachments: [],
    createdBy: "user",
    creationSource: "web",
    inputIntent,
    ...(chat ? { chat } : {}),
  });
const says = (text: string, chat?: BotChatFields) =>
  item({
    type: "assistant_message",
    messageId: MessageId.make(`said:${text}`),
    text,
    streaming: false,
    ...(chat ? { chat, delivery: "async" } : {}),
  });
const works = () => item({ type: "command_execution", input: "ls" });
const texts = (rows: readonly { readonly item: OrchestrationV2TurnItem }[]) =>
  rows.map((row) => ("text" in row.item ? row.item.text : row.item.type));
const view = (items: OrchestrationV2TurnItem[]) => {
  const { main, replies } = botChat(
    items.map((one) => ({ item: one })),
    () => true,
  );
  return { main: texts(main), replies: [...replies.values()].map(texts) };
};

describe("text a bot did not send", () => {
  const sent = { sent: true } as const;
  it.each([
    ["the last words of a turn without the tool", [asks("When?"), works(), says("At 10:15.")]],
    [
      "an answer after a sent remark, without work between",
      [asks("When?"), says("Let me think about the standup.", sent), says("At 10:15.")],
    ],
    [
      "an answer before a sent question",
      [asks("When?"), says("At 10:15."), says("Question: Move it?", sent)],
    ],
    [
      "an answer before a copy a bridge brought later",
      [asks("When?"), says("At 10:15."), says("Good morning", { mirrored: true })],
    ],
    [
      "a labeled answer in the middle of a turn",
      [asks("When?"), says("Result: At 10:15."), works(), says("Cleaned up the calendar.")],
    ],
  ])("shows %s", (_name, items) => {
    expect(view(items).main.some((text) => text.includes("At 10:15."))).toBe(true);
  });

  it.each([
    ["Checking whether the migration is safe to run.", "The migration is **not** safe to run."],
    ["Looking into it.", "The bug is in the chat view. Fixed in abc123."],
    ["Looking into it.", "I sent the invoice to Dana."],
    ["Looking into it.", "I'll wait for your decision: ship today or hold until Monday?"],
    ["I am checking whether all tests passed.", "All tests passed."],
    ["👍", "❌"],
  ])("shows an answer that only resembles what was sent: %s", (remark, answer) => {
    const items = [asks("When?"), says(remark, sent), works(), says(answer)];
    expect(unsentAnswers(items, true)).toEqual(new Set([items[3]!.id]));
  });

  it.each([
    ["a closing word", "(done)"],
    ["the same words again", "Standup is at 10:15."],
    ["a remark that it was sent", "I've sent that to the chat."],
  ])("hides %s beside the sent answer", (_name, closing) => {
    const items = [asks("When?"), says("Result: Standup is at **10:15**.", sent), says(closing)];
    expect(unsentAnswers(items, true).size).toBe(0);
  });
});

it("leaves out what a bot wrote here about an answer it gave in the app it was asked in", () => {
  const source = { app: "Chat", bridge: "chat", thread: "1", message: "1" };
  const answer = says("At 10:15.", { source, mirrored: true });
  const texts = [says("Answered in Chat: the standup is at 10:15."), says("Question: Move it?")];
  const shown = (asked: OrchestrationV2TurnItem) => [
    ...unsentAnswers([asked, answer, ...texts], true),
  ];
  expect(shown(asks("When?", { source }))).toEqual([texts[1]!.id]);
  // Asked here, so the answer here is the one.
  expect(shown(asks("When?"))).toContain(texts[1]!.id);
});

it("keeps a reply in reach while the message above it is not loaded", () => {
  const under = { replyTo: MessageId.make("asked:Long ago") };
  const replies = [asks("And now?", under), says("Now too.", { ...under, sent: true })];
  expect(view(replies)).toEqual({ main: ["And now?"], replies: [["And now?", "Now too."]] });
  expect(view([asks("Long ago"), ...replies])).toEqual({
    main: ["Long ago"],
    replies: [["And now?", "Now too."]],
  });
});

it("shows every message in the order it was written, whichever message it answers", () => {
  const later = (minutes: number, one: OrchestrationV2TurnItem) => ({
    item: { ...one, startedAt: DateTime.makeUnsafe(minutes * 60_000) },
  });
  const under = { replyTo: MessageId.make("asked:Build it"), sent: true } as const;
  const deletedAt = "1970-01-01T00:00:00.000Z";
  const rows = [
    later(1, asks("Build it")),
    later(9, says("Result: Built.", under)),
    later(2, works()),
    later(3, says("On it.", under)),
    later(5, asks("What's for lunch?")),
    later(6, says("Soup.", { replyTo: MessageId.make("asked:What's for lunch?"), sent: true })),
    later(4, says("Taken back", { ...under, deletedAt })),
    // Its first message is not loaded, which hides nothing.
    later(8, says("Rain at noon.", { replyTo: MessageId.make("asked:Long ago"), sent: true })),
  ];
  const flat = flatBotChat(rows, () => true);
  expect(texts(flat)).toEqual([
    "Build it",
    "On it.",
    "What's for lunch?",
    "Soup.",
    "Rain at noon.",
    "Result: Built.",
  ]);
  // The ring stands under the newest message of what is worked on, where the answer will come.
  expect([...workByNewest(flat, new Map([["asked:Build it", { state: "working" }]]))]).toEqual([
    ["said:Result: Built.", { state: "working" }],
  ]);
});

it("labels what a bot sends the way older apps read it", () => {
  expect(sentText({ text: "Ship it?", kind: "question", choices: ["Yes", "No"] })).toBe(
    "Question: Ship it?\n\n1. Yes\n2. No",
  );
  expect(sentText({ text: "Question: Ship it?", kind: "question" })).toBe("Question: Ship it?");
});

describe("what still goes on", () => {
  const question = asks("Compare them");
  const root = MessageId.make("asked:Compare them");
  const launch = item({
    type: "dynamic_tool",
    toolName: "mcp__t3-code__t3_thread_launch",
    input: { message: "Compare" },
    output: { structuredContent: { threadId: "worker" } },
  });
  const work = (
    items: OrchestrationV2TurnItem[],
    runs: object[],
    running: string[] = [],
    messages: object[] = [],
  ) =>
    Object.fromEntries(
      botWork({
        rows: items.map((one) => ({ item: one })),
        runs: runs as never,
        running,
        messages: messages as never,
      }),
    );
  const before = "1969-12-31T23:59:00.000Z worker";

  it("works while a turn is on it, and not once that ended in any way", () => {
    expect(work([question], [{ id: "run-1", status: "running" }])).toEqual({
      [root]: { state: "working" },
    });
    for (const status of ["queued", "completed", "interrupted", "failed", "cancelled"])
      expect(work([question], [{ id: "run-1", status }])).toEqual({});
  });

  it("keeps one active-turn mark across steers, mid-turn replies, restarts, and queued messages", () => {
    const steer = asks("Use eval runners", undefined, "steer");
    const steerId = MessageId.make("asked:Use eval runners");
    const pendingSteer = { ...steer, status: "pending" } as OrchestrationV2TurnItem;
    const reply = says("On it.", { sent: true });
    const replyId = MessageId.make("said:On it.");
    const queued = {
      ...asks("And check logs"),
      runId: RunId.make("run-2"),
    } as OrchestrationV2TurnItem;

    // Read steer: single mark moves to the steer (the duplicate-spinner screenshot case).
    expect(work([question, steer], [{ id: "run-1", status: "running" }])).toEqual({
      [steerId]: { state: "working" },
    });
    // Unread steer: single mark stays on the message the bot has actually read.
    expect(work([question, pendingSteer], [{ id: "run-1", status: "running" }])).toEqual({
      [root]: { state: "working" },
    });
    // Mid-turn bot reply: single mark moves onto the bot's reply.
    expect(work([question, reply], [{ id: "run-1", status: "running" }])).toEqual({
      [replyId]: { state: "working" },
    });
    // Restart continuation after a read steer keeps the single mark on the steer.
    expect(
      work(
        [question, steer],
        [
          { id: "run-1", status: "cancelled" },
          { id: "run-2", status: "running", restartContinuationOfRunId: "run-1" },
        ],
      ),
    ).toEqual({ [steerId]: { state: "working" } });
    // Queued follow-up gets no mark while the running turn keeps its own.
    expect(
      work(
        [question, queued],
        [
          { id: "run-1", status: "running" },
          { id: "run-2", status: "queued" },
        ],
      ),
    ).toEqual({ [root]: { state: "working" } });
    // Launching a worker earlier in the active turn does not add a second waiting mark after a steer.
    expect(work([question, launch, steer], [{ id: "run-1", status: "running" }], [before])).toEqual(
      { [steerId]: { state: "working" } },
    );
  });

  it("derives short semantic activity from the active run's in-progress item", () => {
    const thinking = item({ type: "reasoning", status: "running", text: "..." });
    const reading = item({
      type: "dynamic_tool",
      status: "running",
      toolName: "mcp__t3-code__t3_thread_read",
      input: { threadId: "worker" },
    });
    const compacting = item({ type: "compaction", status: "running" });

    expect(work([question], [{ id: "run-1", status: "starting" }])).toEqual({
      [root]: { state: "working", activity: { kind: "starting" } },
    });
    expect(work([question, thinking], [{ id: "run-1", status: "running" }])).toEqual({
      [root]: { state: "working", activity: { kind: "thinking" } },
    });
    expect(work([question, thinking, reading], [{ id: "run-1", status: "running" }])).toEqual({
      [root]: {
        state: "working",
        activity: {
          kind: "tool",
          toolName: "mcp__t3-code__t3_thread_read",
          input: { threadId: "worker" },
          label: "Reading a T3 thread",
        },
      },
    });
    expect(work([question, compacting], [{ id: "run-1", status: "running" }])).toEqual({
      [root]: { state: "working", activity: { kind: "compacting" } },
    });
  });

  it("goes on with the turn that continues it, and with a thread's report", () => {
    const next = { id: "run-2", status: "running" };
    expect(
      work(
        [question],
        [
          { id: "run-1", status: "cancelled" },
          { ...next, restartContinuationOfRunId: "run-1" },
        ],
      ),
    ).toEqual({ [root]: { state: "working" } });
    expect(
      work([question], [next], [], [{ role: "user", runId: "run-2", chat: { replyTo: root } }]),
    ).toEqual({ [root]: { state: "working" } });
  });

  it("waits only while a thread runs the turn it was given, including delegated children", () => {
    const done = [{ id: "run-1", status: "completed" }];
    const delegated = item({
      type: "dynamic_tool",
      toolName: "mcp__t3-code__delegate_task",
      input: { task: "Review" },
      output: { structuredContent: { childThreadId: "child-1" } },
    });
    const subagent = item({
      type: "subagent",
      subagentId: "node-1",
      origin: "app_owned",
      driver: "claude",
      providerInstanceId: "claude",
      childThreadId: ThreadId.make("child-2"),
      prompt: "Check logs",
      result: null,
    });
    expect(work([question, launch], done, [before])).toEqual({
      [root]: { state: "waiting", threads: ["worker"] },
    });
    expect(
      work([question, launch, delegated, subagent], done, [
        before,
        "1969-12-31T23:59:00.000Z child-1",
        "1969-12-31T23:59:00.000Z child-2",
      ]),
    ).toEqual({
      [root]: { state: "waiting", threads: ["worker", "child-1", "child-2"] },
    });
    expect(work([question, launch], done, ["1970-01-01T01:00:00.000Z worker"])).toEqual({});
    expect(work([question, launch], done, ["1969-12-31T23:59:00.000Z other"])).toEqual({});
  });
});
