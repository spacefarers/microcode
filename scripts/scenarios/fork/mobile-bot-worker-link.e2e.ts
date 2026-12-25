import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import {
  BotMirrorInput,
  CommandId,
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { botGroup } from "@t3tools/shared/fork/threadBots";
import { formatThreadLink } from "@t3tools/shared/threadLinks";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";

import { MOBILE, MOBILE_T3_HOME } from "../../e2e.config.ts";
import { IOS, test } from "../t3-mobile.ts";
import { environmentId, makeState, rpcClient, runPromise } from "../t3.ts";

const encodeMirrorMessage = Schema.encodeEffect(Schema.fromJsonString(BotMirrorInput));

test(
  "A rendered worker link opens from a bot reply and returns to the bot",
  IOS,
  async ({ t3, app, screen, device }) => {
    const project = await t3.project("Bot link project");
    const botName = "Link audit bot";
    const group = botGroup(botName);
    if (!group) throw new Error("The fixture bot name is empty.");
    const bot = await t3.thread({
      project,
      title: botName,
      messages: ["Find the worker"],
    });
    const origin = `http://${MOBILE.host}:${MOBILE.serverPort}`;
    const envId = EnvironmentId.make(await runPromise(environmentId(origin)));
    const workerTitle = "Worker history";
    const linkLabel = "Open the worker history";
    await runPromise(
      Effect.gen(function* () {
        const random = yield* SecureRandom.SecureRandom;
        const first = yield* random.uuidV4();
        const second = yield* random.uuidV4();
        const worker = ThreadId.make(`mcp:launch:${(first + second).replaceAll("-", "")}`);
        const client = yield* rpcClient(MOBILE_T3_HOME, origin);
        const { projects } = yield* client["orchestration.getArchivedShellSnapshot"]({});
        const projectId = projects.find((entry) => entry.workspaceRoot === project)?.id;
        if (!projectId) throw new Error("The scenario project was not found.");
        yield* client["orchestration.dispatchCommand"]({
          type: "thread.create",
          commandId: CommandId.make(yield* random.uuidV4()),
          threadId: worker,
          projectId,
          title: workerTitle,
          group: { ...group, launched: true },
          createdBy: "agent",
          creationSource: "mcp",
          modelSelection: {
            instanceId: ProviderInstanceId.make("devReplay"),
            model: "bench-heavy",
          },
          runtimeMode: "approval-required",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
        });
        const { cli } = makeState(MOBILE_T3_HOME, { T3CODE_PORT: String(MOBILE.serverPort) });
        yield* cli(["thread", "send", worker, "Produce fixture history", "--wait", "--json"]);
        yield* cli(["bot", "add", bot.threadId, botName]);
        yield* cli([
          "bot",
          "mirror",
          yield* encodeMirrorMessage({
            op: "upsert",
            threadId: ThreadId.make(bot.threadId),
            bridge: "scenario",
            outsideThread: bot.threadId,
            outsideMessage: "worker-link",
            app: "Scenario",
            author: "bot",
            conversation: "direct",
            read: true,
            text: `The work is ready. ${formatThreadLink({ environmentId: envId, threadId: worker }, linkLabel)}`,
          }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(NodeCrypto.layer)),
    );

    await t3.open();
    await screen.getByText(botName, { exact: true }).first().tap();
    const link = screen.getByText(linkLabel, { exact: true });
    const opened = screen.getByText(workerTitle, { exact: true });

    await link.tap();
    await expect(opened).toBeVisible();
    await expect(link).not.toBeVisible();
    await app.screenshot("worker-cold");
    await device.back();
    await expect(link).toBeVisible();

    await link.doubleTap();
    await expect(opened).toBeVisible();
    await expect(link).not.toBeVisible();
    await app.screenshot("worker-reopened");
    await device.back();
    await expect(link).toBeVisible();
    await app.screenshot("returned-to-bot");
  },
);
