import { useAtomValue } from "@effect/atom-react";
import {
  type AttentionRailItem,
  type AttentionRailKind,
  selectAttentionRailItems,
} from "@t3tools/client-runtime/state/attention-rail";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { Fragment, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import { LIST_SECTION_RADIUS } from "../components/ui/ListSection";
import { requestThreadMessageJump } from "../features/threads/threadMessageJump";
import { cn } from "../lib/cn";
import { scopedThreadKey } from "../lib/scopedEntities";
import { steadyBotThreadShellsAtom } from "../state/threads";
import { hiddenPrimaryBotEnvironmentIdsAtom } from "./botThreads";
import { useConsoleStyle } from "./consoleStyle";

const LOCK_SYMBOL: AppSymbolName = { ios: "lock", android: "lock" };

function attentionKindLabel(gt: ReturnType<typeof useGT>, kind: AttentionRailKind): string {
  switch (kind) {
    case "page":
      return gt({ context: "attention rail kind: urgent bot page" })`Page`;
    case "approval":
      return gt({ context: "attention rail kind: tool permission approval" })`Approval`;
    case "secret":
      return gt({ context: "attention rail kind: secret or login request" })`Secret`;
    case "question":
      return gt({ context: "attention rail kind: open bot question" })`Question`;
    case "input":
      return gt({ context: "attention rail kind: agent input prompt" })`Input`;
    case "request":
      return gt({ context: "attention rail kind: guest message approval" })`Request`;
    case "limited":
      return gt({ context: "attention rail kind: provider usage limit" })`Limited`;
    case "failed":
      return gt({ context: "attention rail kind: unseen failed run" })`Failed`;
  }
}

function attentionKindSymbol(kind: AttentionRailKind): {
  readonly name: AppSymbolName;
  readonly tintColorClassName: string;
} {
  switch (kind) {
    case "page":
      return { name: "bell.badge", tintColorClassName: "accent-danger-foreground" };
    case "approval":
      return {
        name: "exclamationmark.shield.fill",
        tintColorClassName: "accent-warning-foreground",
      };
    case "secret":
      return { name: LOCK_SYMBOL, tintColorClassName: "accent-primary-text" };
    case "question":
      return { name: "questionmark.circle.fill", tintColorClassName: "accent-primary-text" };
    case "input":
      return {
        name: "questionmark.circle.fill",
        tintColorClassName: "accent-adaptive-indigo-600-300",
      };
    case "request":
      return { name: "person.fill", tintColorClassName: "accent-adaptive-fuchsia-600-300" };
    case "limited":
      return {
        name: "exclamationmark.circle.fill",
        tintColorClassName: "accent-warning-foreground",
      };
    case "failed":
      return {
        name: "exclamationmark.circle.fill",
        tintColorClassName: "accent-danger-foreground",
      };
  }
}

/**
 * Collapsible hairline rail at the top of Home / sidebar showing only blocked or stalled items.
 * Renders nothing (0px) when nothing is waiting on the user.
 */
export function HomeAttentionRail(props: {
  readonly now: string;
  readonly environmentId?: EnvironmentId | null;
  readonly selectedThreadKey?: string | null;
  readonly compact?: boolean;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const consoleStyle = useConsoleStyle();
  const threads = useAtomValue(steadyBotThreadShellsAtom);
  const hiddenPrimaryEnvs = useAtomValue(hiddenPrimaryBotEnvironmentIdsAtom);
  const [open, setOpen] = useState(true);

  const items = selectAttentionRailItems({
    threads,
    lastVisitedAtOf: (thread) => thread.lastVisitedAt,
    now: props.now,
    hiddenPrimaryEnvironmentIds: hiddenPrimaryEnvs,
    environmentId: props.environmentId,
  });

  if (items.length === 0) return null;

  const countByThreadKey = new Map<string, number>();
  for (const item of items) {
    const key = scopedThreadKey(item.thread.environmentId, item.thread.id);
    countByThreadKey.set(key, (countByThreadKey.get(key) ?? 0) + 1);
  }

  const handlePress = (item: AttentionRailItem) => {
    if (item.messageId !== null) {
      requestThreadMessageJump(
        scopedThreadKey(item.thread.environmentId, item.thread.id),
        item.messageId,
      );
    }
    props.onOpen(item.thread);
  };

  return (
    <View className={cn("gap-2 pb-3", props.compact ? "px-3" : "px-5")}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((current) => !current)}
        className={cn(
          "flex-row items-center justify-between gap-2 py-0.5 active:opacity-70",
          Platform.OS === "android" ? "px-4" : "px-2",
        )}
      >
        <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
          <Text
            textRole="footnote"
            className={cn(
              "shrink font-t3-medium text-primary-text",
              consoleStyle?.shelfHeaderClassName,
            )}
          >
            {gt({ context: "home section: threads blocked waiting on the user" })`Waiting on you`}
          </Text>
          <Text
            textRole="footnote"
            className={cn("font-chrome text-2xs text-primary-text")}
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {items.length}
          </Text>
        </View>
        <SymbolView
          name={open ? "chevron.down" : "chevron.right"}
          size={11}
          tintColorClassName="accent-primary-text"
          type="monochrome"
        />
      </Pressable>
      {open ? (
        <View
          className="overflow-hidden border-continuous border-l-2 border-primary bg-grouped-card"
          style={[{ borderRadius: LIST_SECTION_RADIUS }, consoleStyle?.groupedCard]}
        >
          {items.map((item, index) => {
            const key = scopedThreadKey(item.thread.environmentId, item.thread.id);
            const isSelected = props.selectedThreadKey === key;
            const showPreview =
              item.preview !== null && !(isSelected && (countByThreadKey.get(key) ?? 0) === 1);
            const symbol = attentionKindSymbol(item.kind);
            const kindLabel = attentionKindLabel(gt, item.kind);
            return (
              <Fragment key={item.key}>
                {index > 0 ? (
                  <View
                    className="bg-separator"
                    style={{ height: StyleSheet.hairlineWidth, marginLeft: 40, marginRight: 16 }}
                  />
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => handlePress(item)}
                  className="min-h-11 px-3.5 py-2.5"
                  style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
                >
                  <View className="flex-row items-center gap-2">
                    <View className="size-4 items-center justify-center">
                      <SymbolView
                        name={symbol.name}
                        size={14}
                        tintColorClassName={symbol.tintColorClassName}
                        type="monochrome"
                      />
                    </View>
                    <Text
                      className="min-w-0 flex-1 font-t3-medium text-foreground"
                      numberOfLines={1}
                    >
                      {item.title}
                    </Text>
                    <Text className="shrink-0 font-chrome text-3xs uppercase tracking-[0.5px] text-foreground-muted">
                      {kindLabel}
                    </Text>
                  </View>
                  {showPreview ? (
                    <Text
                      className="mt-0.5 pl-6 text-xs leading-snug text-foreground-muted"
                      numberOfLines={2}
                    >
                      {item.preview}
                    </Text>
                  ) : null}
                </Pressable>
              </Fragment>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}
