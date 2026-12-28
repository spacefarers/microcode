import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthSettingsWriteScope,
  type BotNotificationSettings,
  BotNotifyLevel,
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { MUTED_FOREVER, muteUntil } from "@t3tools/shared/fork/botPush";
import { isPrimaryBot } from "@t3tools/shared/fork/threadBots";
import type { AnyRouter } from "@tanstack/react-router";
import { type Msg, msg, T, useGT, useMessages } from "gt-react";
import { EyeIcon, EyeOffIcon } from "lucide-react";
import { useState } from "react";
import { create } from "zustand";

import { DialogWindow } from "../components/DialogWindow";
import { useSearchableSetting } from "../components/settings/settingsSearch";
import { useSettingsScope } from "../components/settings/SettingsScopeContext";
import {
  SettingResetButton,
  SettingsRow,
  SettingsSection,
} from "../components/settings/settingsLayout";
import {
  useScopedSettings,
  useUpdateScopedSettings,
} from "../components/settings/useScopedSettings";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Switch } from "../components/ui/switch";
import { toastManager } from "../components/ui/toast";
import { useClientSettings } from "../hooks/useSettings";
import { randomUUID } from "../lib/utils";
import { useVisibleThreadShells } from "../state/entities";
import { useConnectedEnvironmentIds } from "../state/environments";
import { serverEnvironment } from "../state/server";
import { readEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { formatUpcomingTimestamp } from "../timestampFormat";
import { botNotificationSettingsAtom } from "./botAlerts";
import { hiddenPrimaryBotEnvironmentIdsAtom } from "./primaryBotVisibility";

const DEFAULTS = DEFAULT_SERVER_SETTINGS.botNotifications;

const LEVEL_LABELS = {
  nothing: msg("In the app only"),
  push: msg("Push"),
  page: msg("Push, and page when urgent"),
} satisfies Record<BotNotifyLevel, string | Msg>;

const PUSH_FROM_LABELS = {
  bots: msg("Only bots"),
  all: msg("Every thread"),
} satisfies Record<BotNotificationSettings["pushFrom"], string | Msg>;

const MUTE_CHOICES = {
  off: { label: msg({ context: "mute setting" })`Off`, until: () => null },
  hour: { label: msg("For 1 hour"), until: muteUntil.hour },
  tomorrow: { label: msg("Until tomorrow morning"), until: muteUntil.tomorrow },
  always: { label: msg("Until I turn it back on"), until: muteUntil.always },
} satisfies Record<string, { label: string | Msg; until: (now: Date) => string | null }>;
const isMuteChoice = (value: string | null): value is keyof typeof MUTE_CHOICES =>
  value !== null && Object.hasOwn(MUTE_CHOICES, value);

function MuteSelect(props: {
  label: string;
  /** Null when not muted, undefined when the chosen environments differ. */
  mutedUntil: string | null | undefined;
  onChange: (mutedUntil: string | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [openedAt] = useState(() => Date.now());
  const { mutedUntil } = props;
  const muted = mutedUntil != null && Date.parse(mutedUntil) > openedAt;
  const shown =
    mutedUntil === undefined
      ? gt`Mixed`
      : !muted
        ? m(MUTE_CHOICES.off.label)
        : mutedUntil === MUTED_FOREVER
          ? m(MUTE_CHOICES.always.label)
          : gt`Until ${{ time: formatUpcomingTimestamp(mutedUntil, timestampFormat, openedAt, undefined, m) }}`;
  return (
    <Select
      // Not one of the choices, so choosing "For 1 hour" again starts another hour.
      value="current"
      onValueChange={(value) => {
        if (isMuteChoice(value)) props.onChange(MUTE_CHOICES[value].until(new Date()));
      }}
    >
      <SelectTrigger size="sm" className="w-full sm:w-56" aria-label={props.label}>
        <SelectValue>{() => shown}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {Object.entries(MUTE_CHOICES).map(([value, { label }]) => (
          <SelectItem key={value} hideIndicator value={value}>
            {m(label)}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function ChoiceSelect<Value extends string>(props: {
  label: string;
  value: Value | null;
  options: readonly { value: Value; label: string }[];
  onChange: (value: Value) => void;
}) {
  const gt = useGT();
  return (
    <Select
      value={props.value}
      onValueChange={(value: Value | null) => {
        if (value !== null) props.onChange(value);
      }}
    >
      <SelectTrigger size="sm" className="w-full sm:w-56" aria-label={props.label}>
        <SelectValue>
          {(value: string | null) =>
            props.options.find((option) => option.value === value)?.label ?? gt`Mixed`
          }
        </SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {props.options.map((option) => (
          <SelectItem key={option.value} hideIndicator value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

/** Command palette action to hide or show the top-level bot on writable connected environments. */
export function usePrimaryBotVisibilityPaletteItem(
  router: AnyRouter,
  activeThread: {
    readonly environmentId: EnvironmentId;
    readonly id: ThreadId;
    readonly group?: EnvironmentThreadShell["group"];
  } | null,
  iconClassName: string,
) {
  const gt = useGT();
  const m = useMessages();
  const threads = useVisibleThreadShells();
  const connected = useConnectedEnvironmentIds();
  const hiddenEnvs = useAtomValue(hiddenPrimaryBotEnvironmentIdsAtom);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const targetEnvironmentIds = [
    ...new Set(
      threads
        .filter(
          (thread) =>
            isPrimaryBot(thread.group) &&
            !thread.linkOrigin &&
            thread.archivedAt === null &&
            thread.settledOverride !== "settled" &&
            connected.includes(thread.environmentId) &&
            readEnvironmentScope(thread.environmentId, AuthSettingsWriteScope),
        )
        .map((thread) => thread.environmentId),
    ),
  ];
  if (targetEnvironmentIds.length === 0) return null;
  const anyHidden = targetEnvironmentIds.some((environmentId) => hiddenEnvs.has(environmentId));
  const nextHidden = !anyHidden;
  return {
    kind: "action" as const,
    value: "action:toggle-primary-bot-visibility",
    searchTerms: ["hide bot", "show bot", "top-level bot", "primary bot", "slack", "visibility"],
    title: anyHidden ? gt`Show top-level bot` : gt`Hide top-level bot`,
    icon: anyHidden ? (
      <EyeIcon className={iconClassName} />
    ) : (
      <EyeOffIcon className={iconClassName} />
    ),
    run: async () => {
      for (const environmentId of targetEnvironmentIds) {
        const result = await updateSettings({
          environmentId,
          input: { patch: { hidePrimaryBot: nextHidden } },
        });
        if (result._tag !== "Success") {
          toastManager.add({
            type: "error",
            title: gt`Setting not saved`,
            description:
              thrownErrorMessage(squashAtomCommandFailure(result), m) ??
              gt`Check the connection and try again.`,
          });
          return;
        }
      }
      if (
        nextHidden &&
        activeThread !== null &&
        isPrimaryBot(activeThread.group) &&
        targetEnvironmentIds.includes(activeThread.environmentId)
      ) {
        await router.navigate({ to: "/", replace: true });
      }
    },
  };
}

/** Visibility of the environment's top-level bot in the UI. */
export function TopLevelBotSettingsSection() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const { targets } = useSettingsScope();
  const hidePrimaryBot = useScopedSettings((all) => all.hidePrimaryBot);
  const updateSettings = useUpdateScopedSettings();
  const isMixed = targets.some((target) => target.settings.hidePrimaryBot !== hidePrimaryBot);
  return (
    <SettingsSection id="top-level-bot" title={gt`Top-level bot`}>
      <SettingsRow
        serverScoped
        settingKeys={["hidePrimaryBot"]}
        {...setting("hide-primary-bot")}
        mixed={isMixed}
        description={gt`Hides the top-level bot from the sidebar, shortcuts, and search. It keeps running in the background so Slack and other external messages can still reach it.`}
        resetAction={
          hidePrimaryBot !== DEFAULT_SERVER_SETTINGS.hidePrimaryBot ? (
            <SettingResetButton
              ariaLabel={gt`Reset top-level bot visibility to default`}
              onClick={() =>
                updateSettings({ hidePrimaryBot: DEFAULT_SERVER_SETTINGS.hidePrimaryBot })
              }
            />
          ) : null
        }
        control={
          <Switch
            mixed={isMixed}
            checked={!isMixed && hidePrimaryBot}
            onCheckedChange={(checked) => updateSettings({ hidePrimaryBot: Boolean(checked) })}
            aria-label={gt`Hide top-level bot`}
          />
        }
      />
    </SettingsSection>
  );
}

/** Who may reach the person, and how far, on the chosen environments. */
export function BotNotificationsSection() {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const { targets } = useSettingsScope();
  const settings = useScopedSettings((all) => all.botNotifications);
  const updateSettings = useUpdateScopedSettings();
  const update = (patch: Partial<Omit<BotNotificationSettings, "bots">>) =>
    updateSettings({ botNotifications: patch });
  const mixed = (key: "pushFrom" | "level" | "hideDetails" | "mutedUntil") =>
    targets.some((target) => target.settings.botNotifications[key] !== settings[key]);
  const row = { serverScoped: true, settingKeys: ["botNotifications" as const] };
  return (
    <SettingsSection id="bot-notifications" title={gt`Bot notifications`}>
      <SettingsRow
        {...row}
        {...setting("bot-notifications-from")}
        mixed={mixed("pushFrom")}
        description={gt`Who may send pushes and alerts. Other threads still show their status in the app.`}
        resetAction={
          settings.pushFrom !== DEFAULTS.pushFrom ? (
            <SettingResetButton
              ariaLabel={gt`Reset who may notify you to default`}
              onClick={() => update({ pushFrom: DEFAULTS.pushFrom })}
            />
          ) : null
        }
        control={
          <ChoiceSelect
            label={gt`Who may notify you`}
            value={mixed("pushFrom") ? null : settings.pushFrom}
            options={[
              { value: "bots", label: m(PUSH_FROM_LABELS.bots) },
              { value: "all", label: m(PUSH_FROM_LABELS.all) },
            ]}
            onChange={(pushFrom) => update({ pushFrom })}
          />
        }
      />
      <SettingsRow
        {...row}
        {...setting("bot-notifications-level")}
        mixed={mixed("level")}
        description={gt`How far a bot may go when it needs you. Pushes come only while you are away from your computer. A page repeats until you answer. A bot's own menu can change this for that bot.`}
        resetAction={
          settings.level !== DEFAULTS.level ? (
            <SettingResetButton
              ariaLabel={gt`Reset how bots reach you to default`}
              onClick={() => update({ level: DEFAULTS.level })}
            />
          ) : null
        }
        control={
          <ChoiceSelect
            label={gt`How bots reach you`}
            value={mixed("level") ? null : settings.level}
            options={BotNotifyLevel.literals.map((value) => ({
              value,
              label: m(LEVEL_LABELS[value]),
            }))}
            onChange={(level) => update({ level })}
          />
        }
      />
      <SettingsRow
        {...row}
        {...setting("bot-notifications-mute")}
        mixed={mixed("mutedUntil")}
        description={gt`Silences every bot, urgent pages included. Their questions still show in the app.`}
        control={
          <MuteSelect
            label={gt`Mute all bots`}
            mutedUntil={mixed("mutedUntil") ? undefined : settings.mutedUntil}
            onChange={(mutedUntil) => update({ mutedUntil })}
          />
        }
      />
      <SettingsRow
        {...row}
        {...setting("bot-notifications-hide-details")}
        mixed={mixed("hideDetails")}
        description={gt`Pushes say only that a bot needs an answer, not what it asked.`}
        control={
          <Switch
            mixed={mixed("hideDetails")}
            checked={!mixed("hideDetails") && settings.hideDetails}
            onCheckedChange={(checked) => update({ hideDetails: Boolean(checked) })}
            aria-label={gt`Hide details in pushes`}
          />
        }
      />
    </SettingsSection>
  );
}

const useOpen = create<{ open: { thread: EnvironmentThreadShell; key: string } | null }>(() => ({
  open: null,
}));

/** Opens the level and mute of the bot whose main thread this is. */
export const openBotNotifications = (thread: EnvironmentThreadShell) =>
  useOpen.setState({ open: { thread, key: randomUUID() } });

export function BotNotificationsDialogHost() {
  const open = useOpen((state) => state.open);
  if (!open?.thread.group) return null;
  const close = () => {
    if (useOpen.getState().open === open) useOpen.setState({ open: null });
  };
  const { environmentId, group } = open.thread;
  return (
    <DialogWindow key={open.key} onWindowClosed={close}>
      <BotNotificationsDialog
        environmentId={environmentId}
        botId={group.id}
        name={group.name}
        close={close}
      />
    </DialogWindow>
  );
}

function BotNotificationsDialog(props: {
  environmentId: EnvironmentId;
  botId: string;
  name: string;
  close: () => void;
}) {
  const { environmentId, botId, close } = props;
  const gt = useGT();
  const m = useMessages();
  const settings = useAtomValue(botNotificationSettingsAtom(environmentId));
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const own = settings.bots[botId];
  const [level, setLevel] = useState<BotNotifyLevel | "default">(own?.level ?? "default");
  const [mutedUntil, setMutedUntil] = useState(own?.mutedUntil ?? null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (busy) return;
    setBusy(true);
    const result = await updateSettings({
      environmentId,
      input: {
        patch: {
          botNotifications: {
            bots: { [botId]: { level: level === "default" ? null : level, mutedUntil } },
          },
        },
      },
    });
    if (result._tag === "Success") {
      close();
      return;
    }
    setBusy(false);
    toastManager.add({
      type: "error",
      title: gt`Setting not saved`,
      description:
        thrownErrorMessage(squashAtomCommandFailure(result), m) ??
        gt`Check the connection and try again.`,
    });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogPopup className="sm:max-w-lg">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>{gt`Notifications from ${{ bot: props.name }}`}</DialogTitle>
            <DialogDescription>
              <T>
                Pushes come only while you are away from your computer. A page repeats until you
                answer.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>{gt`When it needs you`}</span>
                <ChoiceSelect
                  label={gt`When it needs you`}
                  value={level}
                  options={[
                    {
                      value: "default" as const,
                      label: gt`Default (${{ level: m(LEVEL_LABELS[settings.level]) }})`,
                    },
                    ...BotNotifyLevel.literals.map((value) => ({
                      value,
                      label: m(LEVEL_LABELS[value]),
                    })),
                  ]}
                  onChange={setLevel}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>{gt`Mute this bot`}</span>
                <MuteSelect
                  label={gt`Mute this bot`}
                  mutedUntil={mutedUntil}
                  onChange={setMutedUntil}
                />
              </div>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={busy}>
              {gt`Save`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
