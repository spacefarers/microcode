import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { type BotMarkState, resolveBotMark } from "@t3tools/client-runtime/state/bot-mark";
import { isBotThread, listBots } from "@t3tools/shared/fork/threadBots";
import { msg, useGT } from "gt-react-native";
import { Fragment, useState } from "react";
import { Pressable, type PressableProps, View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import { SymbolView } from "../components/ui/AppSymbol";
import { ListSection } from "../components/ui/ListSection";
import { Menu } from "../components/ui/Menu";
import { cn } from "../lib/cn";
import { ThreadRowStatus, threadRowStatusLabel } from "../features/threads/thread-list-items";
import { steadyBotThreadShellsAtom } from "../state/threads";
import { useBotMenu } from "./botMenu";

type Thread = EnvironmentThreadShell;

/** The status a bot's row shows: what most needs the person, as the thread list draws it. */
function botMarkLabel(mark: BotMarkState | null) {
  if (mark === null) return undefined;
  if (mark.kind === "status")
    return threadRowStatusLabel(mark.status, { goalActive: mark.goal, unread: false });
  const label = threadRowStatusLabel(mark.kind === "question" ? "input" : "ready", {
    goalActive: false,
    unread: true,
  });
  return (
    label && {
      ...label,
      label:
        mark.kind === "question"
          ? msg({ context: "a bot's row: it asked the user and waits" })`Asked you`
          : msg({ context: "a bot's row: it replied and the user has not read it" })`Unread`,
    }
  );
}

function BotThreadRow(props: {
  thread: Thread;
  /** The threads whose status the row sums up; the thread alone when omitted. */
  family?: readonly Thread[];
  title: string;
  nested?: boolean;
  dimmed?: boolean;
  onPress: NonNullable<PressableProps["onPress"]>;
  onTouchStart?: PressableProps["onTouchStart"];
}) {
  const { thread } = props;
  const mark = resolveBotMark(props.family ?? [thread], thread, (row) => row.lastVisitedAt);
  const label = botMarkLabel(mark);
  const emphasis = mark?.kind === "question" || mark?.kind === "unread";
  return (
    <Pressable
      accessibilityRole="button"
      className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2.5 px-4 py-2.5"
      style={({ pressed }) => ({
        opacity: pressed ? 0.6 : props.dimmed ? 0.6 : 1,
        paddingStart: props.nested ? 28 : 16,
      })}
      onPress={props.onPress}
      onTouchStart={props.onTouchStart}
    >
      {/* Status takes the icon's place, as on web; a quiet bot shows its robot. */}
      <View className="size-4 items-center justify-center">
        {label ? (
          <ThreadRowStatus
            environmentId={thread.environmentId}
            selected={false}
            value={{ kind: "run", label, timerStartedAt: null }}
          />
        ) : props.nested ? null : (
          <SymbolView
            name="robot"
            size={16}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        )}
      </View>
      <Text
        className={cn("min-w-0 flex-1 text-foreground", emphasis && "font-t3-bold")}
        numberOfLines={1}
      >
        {props.title}
      </Text>
    </Pressable>
  );
}

/** Automations' threads, apart from the person's own. */
export function HomeBots(props: { onOpen: (thread: Thread) => void }) {
  const gt = useGT();
  const bots = listBots(useAtomValue(steadyBotThreadShellsAtom).filter(isBotThread));
  const [expanded, setExpanded] = useState<string | null>(null);
  const botMenu = useBotMenu();
  if (bots.length === 0) return null;
  return (
    <View className="px-5 pb-3">
      <ListSection
        title={gt({ context: "list section: automations with their own threads" })`Bots`}
      >
        {bots.map((bot) => {
          const { group, main, others } = bot;
          return (
            <Fragment key={group.id}>
              <View className="flex-row items-center">
                <Menu
                  accessibilityLabel={group.name}
                  actions={botMenu.menu(bot, bots)}
                  style={{ minWidth: 0, flex: 1 }}
                  onPressAction={({ nativeEvent }) => botMenu.run(bot, nativeEvent.event, bots)}
                  shouldOpenOnLongPress
                >
                  <BotThreadRow
                    thread={main}
                    family={expanded === group.id ? [main] : [main, ...others]}
                    title={group.name}
                    dimmed={bot.archived}
                    onPress={() => props.onOpen(main)}
                  />
                </Menu>
                {others.length > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: expanded === group.id }}
                    accessibilityLabel={gt`Threads started by ${{ bot: group.name }}`}
                    className="min-h-11 flex-row items-center gap-1 px-4"
                    onPress={() => setExpanded(expanded === group.id ? null : group.id)}
                  >
                    <Text className="text-foreground-muted">{others.length}</Text>
                    <SymbolView
                      name={expanded === group.id ? "chevron.down" : "chevron.right"}
                      size={11}
                      tintColorClassName="accent-icon-muted"
                      type="monochrome"
                    />
                  </Pressable>
                ) : null}
              </View>
              {expanded === group.id
                ? others.map((thread) => (
                    <BotThreadRow
                      key={thread.id}
                      thread={thread}
                      title={thread.title}
                      nested
                      onPress={() => props.onOpen(thread)}
                    />
                  ))
                : null}
            </Fragment>
          );
        })}
      </ListSection>
    </View>
  );
}
