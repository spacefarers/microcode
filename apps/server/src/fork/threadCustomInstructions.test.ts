import {
  BotChatFields,
  OrchestrationV2AppThread,
  OrchestrationV2ThreadShell,
  THREAD_CUSTOM_INSTRUCTIONS_MAX_LENGTH,
} from "@t3tools/contracts/orchestrationV2";
import {
  MessageId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ServerSettings } from "@t3tools/contracts/settings";
import { ThreadMetadataMcpUpdateInput } from "@t3tools/contracts/threadMetadataMcp";
import { buildThreadCustomInstructions } from "@t3tools/provider-core/server/threadCustomInstructions";
import { historicalMessage } from "@t3tools/provider-core/server/handoffBudget";
import { describe, expect, it } from "vite-plus/test";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import {
  CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
  chunkUtf8,
  codexThreadInstructionsContext,
} from "./codexThreadInstructions.ts";
import { buildMigratedCustomInstructions } from "./migrateBotsToThreads.ts";
import {
  claudeEffectiveQueryPolicyKey,
  makeClaudeQueryOptions,
} from "../orchestration-v2/Adapters/ClaudeAdapter.ts";

const decodeBotChatFields = Schema.decodeSync(BotChatFields);
const decodeUnknownBotChatFields = Schema.decodeUnknownSync(BotChatFields);
const encodeBotChatFields = Schema.encodeSync(BotChatFields);
const decodeServerSettings = Schema.decodeUnknownSync(ServerSettings);
const decodeMetadataUpdate = Schema.decodeSync(ThreadMetadataMcpUpdateInput);

describe("legacy compatibility", () => {
  it("decodes and re-encodes the full BotChatFields schema losslessly", () => {
    const raw = {
      replyTo: "msg-top",
      sent: true,
      choices: ["Yes", "No"],
      source: {
        app: "Slack",
        place: "DM",
        url: "https://slack.example/archives/D1/p1",
        bridge: "slack",
        thread: "D1:123",
        message: "D1:123",
        author: "Michael",
      },
      shown: "Hello from Slack",
      mirrored: true,
      copyOf: "msg-original",
      editedAt: "2026-12-28T10:00:00.000Z",
      read: true,
      deletedAt: "2026-12-28T10:05:00.000Z",
      about: "project-1",
      typedIn: "thread-main",
      from: "thread-worker",
      relay: true,
      relayReplyTo: "msg-topic",
    };
    const decoded = decodeUnknownBotChatFields(raw);
    const reencoded = encodeBotChatFields(decoded);
    expect(reencoded).toEqual(raw);
  });

  it("skips mirrored legacy Slack messages in handoff budget", () => {
    const chat = decodeBotChatFields({
      mirrored: true,
      shown: "Check deploy status",
      source: {
        app: "Slack",
        place: "DM",
        bridge: "slack",
        thread: "D1:1",
        message: "D1:1",
      },
    });
    const skipped = historicalMessage({
      id: "item-1",
      threadId: ThreadId.make("t1"),
      runId: null,
      nodeId: null,
      ordinal: 1,
      status: "completed",
      updatedAt: DateTime.makeUnsafe("2026-12-28T10:00:00.000Z"),
      type: "user_message",
      createdBy: "user",
      creationSource: "server",
      messageId: MessageId.make("m1"),
      inputIntent: "turn",
      text: "[Slack DM] Check deploy status",
      attachments: [],
      chat,
    } as never);
    expect(skipped).toBeNull();
  });

  it("decodes legacy settings.json with botNotifications and hidePrimaryBot cleanly", () => {
    const decoded = decodeServerSettings({
      botNotifications: { pushFrom: "all" },
      hidePrimaryBot: false,
      botQuestionReminderMinutes: 120,
    });
    expect(decoded).toBeDefined();
    expect("botNotifications" in decoded).toBe(false);
    expect("hidePrimaryBot" in decoded).toBe(false);
  });
});

describe("per-thread custom instructions", () => {
  it("keeps full customInstructions on AppThread and only hasCustomInstructions on ThreadShell", () => {
    expect("customInstructions" in OrchestrationV2AppThread.fields).toBe(true);
    expect("customInstructionsVersion" in OrchestrationV2AppThread.fields).toBe(true);
    expect("hasCustomInstructions" in OrchestrationV2ThreadShell.fields).toBe(true);
    expect("customInstructions" in OrchestrationV2ThreadShell.fields).toBe(false);
  });

  it("validates set_instructions MCP input and rejects title + instructions together", () => {
    const ok = decodeMetadataUpdate({
      action: "set_instructions",
      instructions: "Always run targeted tests.",
      expectedVersion: 2,
    });
    expect(ok.action).toBe("set_instructions");
    expect(() =>
      decodeMetadataUpdate({
        action: "set_instructions",
        title: "Nope",
        instructions: "Text",
      }),
    ).toThrow();
  });

  it("returns empty string when unset and escapes closing tags when set", () => {
    expect(buildThreadCustomInstructions(undefined)).toBe("");
    expect(buildThreadCustomInstructions("   ")).toBe("");
    const rendered = buildThreadCustomInstructions("Keep </thread_instructions> safe", "agent");
    expect(rendered).toContain("<thread_instructions>");
    expect(rendered).toContain("notes last updated by you (the agent)");
    expect(rendered).toContain("‹/thread_instructions>");
    expect(rendered).toContain("</thread_instructions>");
  });

  it("chunks Codex additionalContext entries at 4,000 UTF-8 bytes under t3_code_zz_thread_instructions_*", () => {
    const big = "🚀".repeat(2_000) + "a".repeat(3_000);
    const chunks = chunkUtf8(big);
    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks) {
      expect(Buffer.byteLength(chunk, "utf8")).toBeLessThanOrEqual(
        CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
      );
    }
    expect(chunks.join("")).toBe(big);

    const ctx = codexThreadInstructionsContext(big);
    const keys = Object.keys(ctx);
    expect(keys[0]).toBe("t3_code_zz_thread_instructions_01");
    expect(Object.keys(codexThreadInstructionsContext(undefined))).toEqual([]);
  });

  it("keys customInstructions in claudeEffectiveQueryPolicyKey", () => {
    const policy = {
      permissionMode: "default",
      allowDangerouslySkipPermissions: false,
      installPermissionCallback: false,
    } as never;
    const keyA = claudeEffectiveQueryPolicyKey(policy, {}, undefined, "Rule A");
    const keyB = claudeEffectiveQueryPolicyKey(policy, {}, undefined, "Rule B");
    expect(keyA).not.toBe(keyB);
  });

  it("disables Claude system-prompt-snapshot when customInstructions are set or cleared", () => {
    const base = {
      agentFeedback: "off" as const,
      modelSelection: {
        provider: "claudeAgent" as const,
        instanceId: "claudeAgent" as never,
        model: "claude-opus-5-6",
      },
      modelCatalog: { models: [] } as never,
      nativeThreadId: "session-1",
      title: "Thread",
      resume: true,
      cwd: "/tmp",
      permissionMode: "default" as const,
    };
    const plain = makeClaudeQueryOptions(base);
    expect(plain.extraArgs?.["system-prompt-snapshot"]).toBeUndefined();

    const withInstructions = makeClaudeQueryOptions({
      ...base,
      customInstructions: "Keep concise.",
      customInstructionsVersion: 1,
    });
    expect(withInstructions.extraArgs?.["system-prompt-snapshot"]).toBe("off");

    const afterClear = makeClaudeQueryOptions({
      ...base,
      customInstructionsVersion: 2,
    });
    expect(afterClear.extraArgs?.["system-prompt-snapshot"]).toBe("off");
  });

  it("migrates legacy bot group instructions and bot-notes within the 16k limit", () => {
    const migrated = buildMigratedCustomInstructions({
      threadId: "e466d01b-0dd9-4bc0-aa22-2490ea5e0d4f",
      group: {
        id: "bot-mini-michael",
        name: "Mini Michael",
        bot: true,
        instructions: "Custom rule.",
      },
      notesMarkdown: "# Notes for Mini Michael\n\n- Keep threads concise.\n",
    });
    expect(migrated).toContain("/home/ubuntu/slack-bot/RULES.md");
    expect(migrated).toContain("Custom rule.");
    expect(migrated).toContain("Keep threads concise.");
    expect(migrated.length).toBeLessThanOrEqual(THREAD_CUSTOM_INSTRUCTIONS_MAX_LENGTH);
  });
});
