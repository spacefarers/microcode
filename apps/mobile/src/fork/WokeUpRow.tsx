import { wakeNotePreview } from "@t3tools/shared/fork/threadWake";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { Pressable, View, type ColorValue } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import { ThreadDisclosureChevron } from "../features/threads/thread-work-log";

/** Single-line wake divider; tapping reveals the full wake note below the hairline row. */
export function WokeUpRow(props: {
  readonly note: string;
  readonly iconColor: ColorValue;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const preview = wakeNotePreview(props.note);
  const canExpand = props.note.length > 0;
  const label = preview.length > 0 ? gt`Woke up: ${{ note: preview }}` : gt`Woke up`;

  const hairlineRow = (
    <View className="flex-row items-center gap-3">
      <View className="h-px min-w-4 flex-1 bg-separator" />
      <View className="min-w-0 shrink flex-row items-center gap-1.5">
        <SymbolView name="alarm" size={12} tintColor={props.iconColor} type="monochrome" />
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          className="min-w-0 shrink font-t3-medium text-xs text-foreground-muted"
        >
          {label}
        </Text>
        {canExpand ? (
          <ThreadDisclosureChevron
            expanded={props.expanded}
            collapsedDirection="down"
            size={9}
            tintColor={props.iconColor}
          />
        ) : null}
      </View>
      <View className="h-px min-w-4 flex-1 bg-separator" />
    </View>
  );

  return (
    <View className="mb-3 px-1 py-1">
      {canExpand ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ expanded: props.expanded }}
          hitSlop={8}
          className="active:opacity-70"
          onPress={() => {
            void Haptics.selectionAsync();
            props.onToggle();
          }}
        >
          {hairlineRow}
        </Pressable>
      ) : (
        hairlineRow
      )}
      {props.expanded && canExpand ? (
        <View className="mt-2 rounded-lg bg-subtle px-3 py-2.5">
          <Text selectable className="font-t3-regular text-xs leading-5 text-foreground-muted">
            {props.note}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
