import type { MenuAction } from "@react-native-menu/menu";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthSettingsWriteScope,
  type BotNotificationSettings,
  type BotNotifyLevel,
  type EnvironmentId,
  type ServerConfig,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { MUTED_FOREVER, muteUntil } from "@t3tools/shared/fork/botPush";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { getMessages, msg } from "gt-react-native";
import { Linking } from "react-native";

import * as Dialog from "../components/ui/Dialog";
import { supportsAgentAwarenessPush } from "../features/agent-awareness/capabilities";
import { requestAgentNotificationPermission } from "../features/agent-awareness/notificationPermissions";
import { refreshAgentAwarenessRegistration } from "../features/agent-awareness/remoteRegistration";
import { hasCloudPublicConfig } from "../features/cloud/publicConfig";
import type { MessageResolver } from "../i18n/messages";
import { runtime } from "../lib/runtime";
import { appAtomRegistry } from "../state/atom-registry";
import { serverEnvironment } from "../state/server";
import { readEnvironmentScope } from "../state/session";

export const BOT_LEVELS: ReadonlyArray<{
  readonly level: BotNotifyLevel;
  readonly label: string;
  readonly description: string;
}> = [
  {
    level: "page",
    label: msg("Push, and page when urgent"),
    description: msg(
      "One push when it asks you something. If that cannot wait, your phone sounds again until you answer.",
    ),
  },
  {
    level: "push",
    label: msg("Push"),
    description: msg("One push when it asks you something, urgent or not."),
  },
  {
    level: "nothing",
    label: msg("In the app only"),
    description: msg("Its questions never reach this phone as notifications."),
  },
];

const MUTES: ReadonlyArray<{
  readonly id: string;
  readonly label: string;
  readonly until: (now: Date) => string;
}> = [
  {
    id: "mute:hour",
    label: msg("For 1 hour"),
    until: muteUntil.hour,
  },
  {
    id: "mute:tomorrow",
    label: msg("Until tomorrow morning"),
    until: muteUntil.tomorrow,
  },
  {
    id: "mute:always",
    label: msg("Until I turn it back on"),
    until: muteUntil.always,
  },
];
const UNMUTE = "unmute";

/** When a mute that still holds ends, for people, or null when nothing is muted. */
export function mutedUntilLabel(
  mutedUntil: string | null | undefined,
  resolve: MessageResolver,
): string | null {
  if (!mutedUntil || Date.parse(mutedUntil) <= Date.now()) return null;
  if (mutedUntil === MUTED_FOREVER) return resolve(msg("Until I turn it back on"));
  const time = new Date(mutedUntil).toLocaleString([], {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  });
  return resolve(msg`Until ${{ time }}`);
}

/** Menu items that mute for a while, or end the mute. */
export function muteActions(
  mutedUntil: string | null | undefined,
  resolve: MessageResolver,
): MenuAction[] {
  const until = mutedUntilLabel(mutedUntil, resolve);
  return until === null
    ? MUTES.map(({ id, label }) => ({ id, title: resolve(label) }))
    : [{ id: UNMUTE, title: resolve(msg("Unmute")), subtitle: until, image: "bell" }];
}

/** The `mutedUntil` that a chosen mute item stands for, or undefined for another item. */
export function mutedUntilFor(action: string): string | null | undefined {
  if (action === UNMUTE) return null;
  return MUTES.find(({ id }) => id === action)?.until(new Date());
}

export const supportsBotNotifications = (
  config: Pick<ServerConfig, "environment"> | null | undefined,
) => config?.environment.capabilities.botNotifications === true;

const BOT_NOTIFICATIONS = "notifications:";
const LEVEL = "level:";

/** One bot's level and mute, for its long-press menu. */
export function botNotificationSubmenu(
  environmentId: EnvironmentId,
  settings: BotNotificationSettings,
  botId: string,
  resolve: MessageResolver,
): MenuAction[] {
  const own = settings.bots[botId];
  const level = own?.level ?? settings.level;
  const attributes = { disabled: !readEnvironmentScope(environmentId, AuthSettingsWriteScope) };
  const section = (id: string, actions: readonly MenuAction[]): MenuAction => ({
    id: `${BOT_NOTIFICATIONS}${id}`,
    title: "",
    displayInline: true,
    subactions: actions.map((action) => ({
      ...action,
      id: `${BOT_NOTIFICATIONS}${action.id}`,
      attributes,
    })),
  });
  return [
    section(
      "levels",
      BOT_LEVELS.map((choice) => ({
        id: `${LEVEL}${choice.level}`,
        title: resolve(choice.label),
        state: choice.level === level ? "on" : "off",
      })),
    ),
    {
      ...section("mutes", muteActions(own?.mutedUntil, resolve)),
      title: resolve(msg("Mute this bot")),
    },
  ];
}

/** Saves what was chosen in `botNotificationSubmenu`. False when it was another menu's item. */
export function runBotNotificationAction(
  environmentId: EnvironmentId,
  botId: string,
  action: string,
): boolean {
  if (!action.startsWith(BOT_NOTIFICATIONS)) return false;
  const choice = action.slice(BOT_NOTIFICATIONS.length);
  const level = BOT_LEVELS.find((entry) => choice === `${LEVEL}${entry.level}`)?.level;
  const mutedUntil = mutedUntilFor(choice);
  if (level !== undefined) {
    void save(environmentId, { bots: { [botId]: { level } } });
    if (level !== "nothing") void askToNotify();
  } else if (mutedUntil !== undefined) {
    void save(environmentId, { bots: { [botId]: { mutedUntil } } });
  }
  return true;
}

async function save(
  environmentId: EnvironmentId,
  botNotifications: NonNullable<ServerSettingsPatch["botNotifications"]>,
) {
  const result = await runAtomCommand(
    appAtomRegistry,
    serverEnvironment.updateSettings,
    { environmentId, input: { patch: { botNotifications } } },
    { reportFailure: false },
  );
  if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
  const m = await getMessages();
  Dialog.alert(
    m(msg("Could not save settings")),
    errorDisplayMessage(squashAtomCommandFailure(result), m),
  );
}

/**
 * Asks iOS for permission at the moment the person chooses to hear from a bot. Without it nothing
 * reaches the phone, and only Settings > Notifications asked before.
 */
export async function askToNotify(): Promise<void> {
  if (!hasCloudPublicConfig() || !supportsAgentAwarenessPush()) return;
  const result = await runtime.runPromiseExit(
    requestAgentNotificationPermission.pipe(
      Effect.tap((permission) =>
        permission.type === "granted" ? refreshAgentAwarenessRegistration() : Effect.void,
      ),
    ),
  );
  if (Exit.isFailure(result)) {
    console.warn("[notifications] could not ask for permission", Cause.squash(result.cause));
    return;
  }
  if (result.value.type !== "denied") return;
  const m = await getMessages();
  Dialog.alert(
    m(msg("Notifications disabled")),
    m(msg("Your choice is saved, but this phone does not allow notifications from the app.")),
    [
      { text: m(msg("Cancel")), style: "cancel" },
      { text: m(msg("Open Settings")), onPress: () => void Linking.openSettings() },
    ],
  );
}
