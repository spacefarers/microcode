import {
  AuthSettingsWriteScope,
  type BotNotificationSettings as Settings,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import { AppText as Text } from "../components/ui/AppText";
import { ListChoiceRow } from "../components/ui/ListChoiceRow";
import { ListRow } from "../components/ui/ListRow";
import { Menu } from "../components/ui/Menu";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import { SettingsSwitchRow } from "../features/settings/components/SettingsSwitchRow";
import { useSettingsEnvironmentFilter } from "../features/settings/settings-environment-filter";
import {
  managedSettingReason,
  resolveMobileSettingsTargets,
} from "../features/settings/settings-scoped-server";
import { useSettingsWriter } from "../features/settings/useSettingsWriter";
import { useEnvironmentsWithScope } from "../state/session";
import {
  askToNotify,
  BOT_LEVELS,
  mutedUntilFor,
  mutedUntilLabel,
  muteActions,
  supportsBotNotifications,
} from "./botNotificationActions";

/** Whether some environment still sends pushes for ordinary threads, as every one did before. */
export function useThreadsMayNotify(): boolean {
  const { selectedTargets } = useSettingsEnvironmentFilter();
  return (
    selectedTargets.length === 0 ||
    selectedTargets.some(
      ({ serverConfig }) =>
        !supportsBotNotifications(serverConfig) ||
        serverConfig.settings.botNotifications.pushFrom === "all",
    )
  );
}

/** Who may reach this phone, and how far. Each environment keeps its own choices. */
export function BotNotificationSettings() {
  const gt = useGT();
  const m = useMessages();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const environments = selectedTargets.filter((target) =>
    supportsBotNotifications(target.serverConfig),
  );
  const writable = useEnvironmentsWithScope(selectedTargets, AuthSettingsWriteScope);
  const writeSettings = useSettingsWriter();
  const [saving, setSaving] = useState(false);
  if (environments.length === 0) return null;

  const all = environments.map((target) => target.serverConfig.settings.botNotifications);
  const uniform = <K extends keyof Settings>(key: K): Settings[K] | null =>
    all.every((settings) => settings[key] === all[0]![key]) ? all[0]![key] : null;
  const targets = resolveMobileSettingsTargets(environments, null);
  const managed = managedSettingReason(targets, ["botNotifications"], m);
  const disabled =
    saving ||
    managed !== undefined ||
    !environments.every((target) => writable.has(target.environmentId));
  const write = (botNotifications: NonNullable<ServerSettingsPatch["botNotifications"]>) => {
    setSaving(true);
    void writeSettings(
      targets,
      environments.map(({ environmentId }) => ({ environmentId, patch: { botNotifications } })),
    ).finally(() => setSaving(false));
  };
  const mixed = (key: keyof Settings) =>
    uniform(key) === null ? (
      <Text className="px-2 text-sm text-foreground-muted android:px-4">{gt`Mixed`}</Text>
    ) : null;
  // The latest end, as the mute covers every environment shown here.
  const mutedUntil = all.reduce(
    (latest, settings) => ((settings.mutedUntil ?? "") > latest ? settings.mutedUntil! : latest),
    "",
  );
  const muted = mutedUntilLabel(mutedUntil, m);

  return (
    <>
      <SettingsSection title={gt`Who may notify you`} trailing={mixed("pushFrom")} footer={managed}>
        <ListChoiceRow
          label={gt`Only bots`}
          description={gt`Other threads, and the ones bots start, stay quiet. Live Activities still show their progress.`}
          selected={uniform("pushFrom") === "bots"}
          disabled={disabled}
          onPress={() => write({ pushFrom: "bots" })}
        />
        <ListChoiceRow
          label={gt`Every thread`}
          description={gt`Threads also notify you themselves.`}
          selected={uniform("pushFrom") === "all"}
          separated
          disabled={disabled}
          onPress={() => write({ pushFrom: "all" })}
        />
      </SettingsSection>
      <SettingsSection
        title={gt({ context: "list section: automations with their own threads" })`Bots`}
        trailing={mixed("level")}
        footer={gt`Nothing is sent while you are at a computer, except a page you leave unanswered there. To change one bot, hold it in the thread list.`}
      >
        {BOT_LEVELS.map((choice, index) => (
          <ListChoiceRow
            key={choice.level}
            label={m(choice.label)}
            description={m(choice.description)}
            selected={uniform("level") === choice.level}
            separated={index > 0}
            disabled={disabled}
            onPress={() => {
              write({ level: choice.level });
              if (choice.level !== "nothing") void askToNotify();
            }}
          />
        ))}
      </SettingsSection>
      <SettingsSection>
        <SettingsSwitchRow
          icon="eye.slash"
          label={gt`Hide details`}
          subtitle={gt`Notifications say only that a bot needs you. Their text otherwise passes through Apple.`}
          value={uniform("hideDetails")}
          disabled={disabled}
          onValueChange={(hideDetails) => write({ hideDetails })}
        />
        <Menu
          title={gt`Mute all bots`}
          actions={muteActions(mutedUntil, m)}
          onPressAction={({ nativeEvent }) => {
            const until = mutedUntilFor(nativeEvent.event);
            if (until !== undefined && !disabled) write({ mutedUntil: until });
          }}
        >
          <ListRow
            icon="bell.slash"
            label={gt`Mute all bots`}
            detail={muted ?? gt({ context: "mute setting" })`Off`}
            disabled={disabled}
            onPress={() => undefined}
          />
        </Menu>
      </SettingsSection>
    </>
  );
}
