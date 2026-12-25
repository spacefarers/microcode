import { isBotGroup } from "@t3tools/shared/fork/threadBots"; // microcode
import type { EnvironmentId, ThreadGroup } from "@t3tools/contracts";

import { readEnvironmentThreadGroupsEnabled, readThreadShells } from "../state/entities";

/**
 * The group a group draft's first send starts its thread in, under the group's current name.
 * Undefined when the draft has no group or the machine it sends to has Thread groups off.
 */
export function draftSendGroup(
  group: ThreadGroup | undefined,
  environmentId: EnvironmentId,
): ThreadGroup | undefined {
  if (!group) return undefined;
  // microcode: a bot lists under Bots whether or not Thread groups is on
  if (!isBotGroup(group) && !readEnvironmentThreadGroupsEnabled(environmentId)) return undefined;
  if (group.teammate) return group; // microcode: never turn a teammate draft into a different bot
  const copies = readThreadShells().flatMap((thread) =>
    thread.group?.id === group.id ? [thread.group] : [],
  );
  return copies.find((copy) => copy.icon) ?? copies[0] ?? group;
}
