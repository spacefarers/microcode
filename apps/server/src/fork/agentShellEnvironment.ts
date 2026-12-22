import type { ProviderInstanceId } from "@t3tools/contracts";
import type { SecretResolver } from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import type * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";

import { deriveProviderInstanceConfigMap } from "../provider/ProviderInstanceRegistryHydration.ts";
import type { ServerSettingsService } from "../serverSettings.ts";
import type { AgentSourceControlEnvironment } from "../sourceControl/AgentSourceControlEnvironment.ts";
import { resolveProviderInstanceTerminalEnvironment } from "../terminal/Manager.ts";

export interface AgentShellEnvironment {
  readonly env: NodeJS.ProcessEnv;
  /** The values among them that must never show in what a command prints. */
  readonly secrets: readonly string[];
}

const NAMES_AGENT = new Set(["GH_TOKEN", "GITHUB_TOKEN"]);
/** Shorter than this, a value would match half of any text and hides nothing. */
const SECRET_CHARS = 4;

/**
 * What an agent's own shell has beyond the server's environment, so a command the server runs for
 * it acts as the same accounts and never as stronger ones. Fails with what it cannot work out.
 */
export const makeAgentShellEnvironment = (services: {
  readonly settings: ServerSettingsService["Service"];
  readonly forges: AgentSourceControlEnvironment["Service"];
  readonly secrets: SecretResolver["Service"];
  readonly path: Path.Path;
}) =>
  Effect.fn("AgentShellEnvironment.resolve")(function* (
    cwd: string,
    instanceId: ProviderInstanceId,
  ) {
    const unknown = Effect.mapError(
      () => "Could not work out which accounts this bot's provider uses.",
    );
    // The same accounts as a terminal opened for that provider, its own sign-in folder included.
    const terminal = yield* resolveProviderInstanceTerminalEnvironment({
      deriveProviderInstanceConfigMap,
      serverSettings: services.settings,
      path: services.path,
      rawProviderInstanceId: instanceId,
      env: undefined,
    }).pipe(unknown);
    const settings = yield* services.settings.getSettings.pipe(unknown);
    const variables = deriveProviderInstanceConfigMap(settings)[instanceId]?.environment ?? [];
    const env: NodeJS.ProcessEnv = { ...terminal.env };
    const secrets: string[] = [];
    for (const { name, value, sensitive } of variables) {
      if (typeof value === "string") {
        if (sensitive) secrets.push(value);
        continue;
      }
      // Terminals go without these; the provider has them, and so does its shell.
      const [secret] = yield* services.secrets.read([value]);
      if (!secret?.trim())
        return yield* Effect.fail(`Could not read ${name}, which the bot's provider sets.`);
      env[name] = secret;
      secrets.push(secret);
    }
    // A token set on the provider itself names who that agent is, as in RuntimePolicy.
    if (!variables.some(({ name }) => NAMES_AGENT.has(name))) {
      for (const [name, value] of Object.entries(yield* services.forges.forCheckout(cwd))) {
        env[name] = Redacted.value(value);
        secrets.push(Redacted.value(value));
      }
    }
    return {
      env,
      secrets: secrets.filter((secret) => secret.trim().length >= SECRET_CHARS),
    } satisfies AgentShellEnvironment;
  });
