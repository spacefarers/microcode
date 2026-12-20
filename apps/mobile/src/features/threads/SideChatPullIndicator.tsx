// microcode: fork-owned. The hint above the composer while the chat is pulled past its end.
import { useGT } from "gt-react-native";
import { View } from "react-native";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
} from "react-native-reanimated";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";
import { FLOATING_WORKING_CONTROL_COVERAGE } from "./floating-working-control";
import type { SideChatPullGesture } from "./useSideChatPullGesture";

/** Takes no height, so the composer and the feed's bottom inset never move for it. */
export function SideChatPullIndicator(props: {
  readonly gesture: Pick<SideChatPullGesture, "progress" | "armed" | "starting">;
}) {
  const gt = useGT();
  const reduceMotion = useReducedMotion();
  const { progress, armed, starting } = props.gesture;
  const style = useAnimatedStyle(() => {
    const value = progress.get();
    const opacity = interpolate(value, [0.15, 0.5], [0, 1], Extrapolation.CLAMP);
    if (reduceMotion) return { opacity };
    return {
      opacity,
      transform: [
        { translateY: interpolate(value, [0, 1], [12, 0], Extrapolation.CLAMP) },
        { scale: value >= 1 ? 1 : 0.94 },
      ],
    };
  });
  const label = starting
    ? gt`Starting side chat…`
    : armed
      ? gt`Release for side chat`
      : gt`Pull to start a side chat`;
  return (
    <View
      pointerEvents="none"
      style={{ height: 0 }}
      // Visual feedback for a touch gesture; VoiceOver starts side chats from the header menu.
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.View
        className="items-center"
        style={[
          { position: "absolute", left: 0, right: 0, bottom: FLOATING_WORKING_CONTROL_COVERAGE },
          style,
        ]}
      >
        <View
          className={cn(
            "flex-row items-center gap-1.5 rounded-full px-3 py-1.5",
            armed || starting ? "bg-primary" : "bg-subtle",
          )}
        >
          <SymbolView
            name="bubble.left.and.bubble.right"
            size={12}
            tintColorClassName={
              armed || starting ? "accent-primary-foreground" : "accent-foreground-muted"
            }
          />
          <Text
            className={cn(
              "text-xs",
              armed || starting ? "text-primary-foreground" : "text-foreground-muted",
            )}
          >
            {label}
          </Text>
        </View>
      </Animated.View>
    </View>
  );
}
