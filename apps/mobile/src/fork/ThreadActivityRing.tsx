import { useIsFocused } from "@react-navigation/native";
import { use, useEffect } from "react";
import { Animated, Easing, StyleSheet, useAnimatedValue, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { useResolveClassNames } from "uniwind";

import { usePaneRole } from "../components/ui/Pane";
import { useAppActive, useReduceMotionEnabled } from "../lib/appState";
import { cn } from "../lib/cn";
import {
  NativePrimaryColumnContext,
  NativeWorkspaceTabActivityContext,
} from "../native/v5-workspace-context";

export type ThreadActivity = "working" | "waiting";

const SIZE = 15;
const DURATION_MS = { working: 1400, waiting: 3200 } as const;

/**
 * Whether the list around the icon is on screen. In a column its route stays unfocused under the
 * page beside it, so focus alone would freeze every icon while a thread is open there.
 */
function useListOnScreen() {
  const focused = useIsFocused();
  const inSidebar = usePaneRole() === "sidebar";
  const primaryColumn = use(NativePrimaryColumnContext);
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  return tabActive && (primaryColumn ? primaryColumn.presented : focused || inSidebar);
}

/**
 * A busy thread's status icon, as on web: working orbits an arc, waiting breathes a core inside a
 * still ring. React Native's Animated on the native driver, because looping Reanimated frames
 * starve React's commits (docs/internals/16_performance-regressions.md).
 */
export function ThreadActivityRing(props: {
  readonly state: ThreadActivity;
  readonly colorClassName: string;
}) {
  const { state } = props;
  const { color } = useResolveClassNames(props.colorClassName);
  const appIsActive = useAppActive();
  const reducedMotion = useReduceMotionEnabled();
  const listIsOnScreen = useListOnScreen();
  const progress = useAnimatedValue(0, { useNativeDriver: true });
  const moving = appIsActive && listIsOnScreen && !reducedMotion;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs the native loop only while the row can be seen, and stops it on cleanup
  useEffect(() => {
    progress.setValue(0);
    if (!moving) return;
    const loop = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: DURATION_MS[state],
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [moving, progress, state]);

  const rotate = progress.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  const scale = progress.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1.15, 0.6, 1.15] });
  const opacity = progress.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, 0.35, 1] });
  const working = state === "working";
  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.ring}
    >
      <Svg width={SIZE} height={SIZE} viewBox="0 0 14 14" fill="none" style={styles.layer}>
        <Circle
          cx={7}
          cy={7}
          r={5.5}
          stroke={color}
          strokeWidth={1.75}
          opacity={working ? 0.22 : 0.45}
        />
      </Svg>
      {working ? (
        <Animated.View style={[styles.layer, { transform: [{ rotate }] }]}>
          <Svg width={SIZE} height={SIZE} viewBox="0 0 14 14" fill="none">
            <Path
              d="M7 1.5A5.5 5.5 0 0 1 11.76 9.75"
              stroke={color}
              strokeWidth={1.75}
              strokeLinecap="round"
            />
          </Svg>
        </Animated.View>
      ) : null}
      <Animated.View
        style={[
          styles.core,
          { backgroundColor: color },
          working ? null : { opacity, transform: [{ scale }] },
        ]}
      />
    </View>
  );
}

/** The rule between the Working section and the threads below it. */
export function WorkingSectionEnd(props: { readonly pane: "screen" | "sidebar" }) {
  const sidebar = props.pane === "sidebar";
  return (
    <View className={cn("py-2", sidebar ? "px-3" : "px-5")}>
      <View className={cn("h-px", sidebar ? "bg-drawer-border" : "bg-border")} />
    </View>
  );
}

const styles = StyleSheet.create({
  ring: { width: SIZE, height: SIZE, alignItems: "center", justifyContent: "center" },
  layer: { position: "absolute", top: 0, left: 0 },
  core: { width: 4, height: 4, borderRadius: 2 },
});
