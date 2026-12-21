import { MOBILE_SHAPE } from "../../lib/designTokens";
import { cn } from "../../lib/cn"; // microcode
import type { ReactNode } from "react";
import { Platform, View } from "react-native";

import { useConsoleStyle } from "../../fork/consoleStyle"; // microcode
import { AppText as Text } from "./AppText";

export const LIST_SECTION_RADIUS =
  Platform.OS === "android" ? MOBILE_SHAPE.group.android : MOBILE_SHAPE.group.ios;

export function ListSection(props: {
  readonly title?: string;
  readonly titleIcon?: ReactNode;
  readonly trailing?: ReactNode;
  readonly children: ReactNode;
  readonly footer?: string;
}) {
  const consoleStyle = useConsoleStyle(); // microcode: Console section headers and hairline cards
  return (
    <View className="gap-2">
      {props.title ? (
        <View className="flex-row items-center justify-between gap-3">
          <View
            className={
              Platform.OS === "android"
                ? "min-w-0 flex-1 flex-row items-center gap-2 px-4"
                : "min-w-0 flex-1 flex-row items-center gap-2 px-2"
            }
          >
            {props.titleIcon}
            <Text
              textRole="footnote"
              className={cn(
                "shrink font-t3-medium text-foreground-muted",
                consoleStyle?.shelfHeaderClassName, // microcode
              )}
            >
              {props.title}
            </Text>
          </View>
          {props.trailing}
        </View>
      ) : null}
      <View
        className="overflow-hidden border-continuous bg-grouped-card"
        style={[{ borderRadius: LIST_SECTION_RADIUS }, consoleStyle?.groupedCard]} // microcode
      >
        {props.children}
      </View>
      {props.footer ? (
        <Text textRole="footnote" className="px-4 text-foreground-muted">
          {props.footer}
        </Text>
      ) : null}
    </View>
  );
}
