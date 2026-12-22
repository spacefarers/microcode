import type { OrchestrationV2ThreadShell } from "@t3tools/contracts";
import { isBotGroup } from "@t3tools/shared/fork/threadBots";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerSettings from "../serverSettings.ts";

/**
 * Whether a thread may alert the person's phone by itself when it finishes, fails or waits. A bot
 * speaks for its threads and has pushes of its own, so these alerts are for ordinary threads.
 */
export class AgentAlerts extends Context.Reference<
  (thread: Pick<OrchestrationV2ThreadShell, "group"> | null) => Effect.Effect<boolean>
>("microcode/fork/AgentAlerts", { defaultValue: () => () => Effect.succeed(true) }) {}

export const layer = Layer.effect(
  AgentAlerts,
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    return (thread) =>
      settings.getSettings.pipe(
        Effect.map(
          ({ botNotifications }) =>
            botNotifications.pushFrom === "all" && !isBotGroup(thread?.group),
        ),
        Effect.orElseSucceed(() => false),
      );
  }),
);
