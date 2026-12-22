import type { ProviderInstanceEnvironmentVariable, ProviderInstanceId } from "@t3tools/contracts";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import type { SecretResolver } from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import type { ServerSettingsService } from "../serverSettings.ts";
import type { AgentSourceControlEnvironment } from "../sourceControl/AgentSourceControlEnvironment.ts";

export interface AgentShellEnvironment {
  readonly env: NodeJS.ProcessEnv;
  /** The values among them that must never show in what a command prints. */
  readonly secrets: readonly string[];
}

const NAMES_AGENT = new Set(["GH_TOKEN", "GITHUB_TOKEN"]);

/**
 * What an agent's own shell has beyond the server's environment, so a command the server runs for
 * it acts as the same accounts and never as stronger ones. Fails with the variable it cannot read.
 */
export const makeAgentShellEnvironment = (services: {
  readonly settings: ServerSettingsService["Service"]["getSettings"];
  readonly forges: AgentSourceControlEnvironment["Service"];
  readonly secrets: SecretResolver["Service"];
}) =>
  Effect.fn("AgentShellEnvironment.resolve")(function* (
    cwd: string,
    instanceId: ProviderInstanceId,
  ) {
    const settings = yield* services.settings.pipe(
      Effect.mapError(() => "Could not read the settings of the bot's provider."),
    );
    const variables = settings.providerInstances[instanceId]?.environment ?? [];
    const resolved: ProviderInstanceEnvironmentVariable[] = [];
    for (const variable of variables) {
      if (typeof variable.value === "string") {
        resolved.push(variable);
        continue;
      }
      const [value] = yield* services.secrets.read([variable.value]);
      if (!value?.trim())
        return yield* Effect.fail(`Could not read ${variable.name}, which its provider sets.`);
      resolved.push({ ...variable, value, sensitive: true });
    }
    // A token set on the provider itself names who that agent is, as in RuntimePolicy.
    const forge = resolved.some(({ name }) => NAMES_AGENT.has(name))
      ? {}
      : yield* services.forges.forCheckout(cwd);
    const forgeValues = Object.fromEntries(
      Object.entries(forge).map(([name, value]) => [name, Redacted.value(value)]),
    );
    return {
      env: { ...forgeValues, ...(yield* mergeProviderInstanceEnvironment(resolved, {})) },
      secrets: [
        ...Object.values(forgeValues),
        ...resolved.flatMap(({ sensitive, value }) =>
          sensitive && typeof value === "string" ? [value] : [],
        ),
      ],
    } satisfies AgentShellEnvironment;
  });
