import { SEND_DURATION_MS, sendProgress } from "@t3tools/client-runtime/send-motion";
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text } from "react-native";
import Animated, {
  Easing,
  interpolateColor,
  measure,
  ReduceMotion,
  useAnimatedRef,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useConsoleStyle } from "../../fork/consoleStyle";
import { flattenThemeColor, themeColorContrastRatio } from "../../lib/mobileTheme";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useComposerTextRole } from "../settings/appearance/useScaledTextRole";

// Keep the origin aligned with the px-3.5 / py-2.5 content in ThreadFeed.
export const USER_BUBBLE_HORIZONTAL_PADDING = 3.5 * 3.5;
const USER_BUBBLE_VERTICAL_PADDING = 2.5 * 3.5;

export interface SendOrigin {
  readonly left: number;
  readonly top: number;
  readonly width: number;
}

interface Flight extends SendOrigin {
  readonly messageId: MessageId;
  readonly text: string;
}

export function useSendMotion() {
  const [flight, setFlight] = useState<Flight | null>(null);
  const target = useAnimatedRef<Animated.View>();
  const overlay = useAnimatedRef<Animated.View>();
  const progress = useSharedValue(1);
  const consoleStyle = useConsoleStyle();
  const body = useComposerTextRole();
  const { fontFamilies, themeVariables: theme } = useAppearancePreferences();
  const bubble = theme["--color-user-bubble"];
  const ink = theme["--color-user-bubble-foreground"];
  const composer = flattenThemeColor(theme["--color-composer-surface"], theme["--color-screen"]);
  const startColor = themeColorContrastRatio(ink, composer) >= 4.5 ? composer : bubble;

  // Both the list and the keyboard can move while the message is in flight.
  const geometry = useDerivedValue(() => {
    const t = progress.get();
    if (!flight || t < 0 || t >= 1) return null;
    const to = measure(target);
    const root = measure(overlay);
    if (!to || !root || !to.width || !to.height) return null;
    const { x, y, tone } = sendProgress(t);
    const left = flight.left - root.pageX - USER_BUBBLE_HORIZONTAL_PADDING;
    const width = flight.width + 2 * USER_BUBBLE_HORIZONTAL_PADDING;
    const top = flight.top - root.pageY - USER_BUBBLE_VERTICAL_PADDING;
    return {
      left: left + (to.pageX - root.pageX - left) * x,
      top: top + (to.pageY - root.pageY - top) * y,
      width: width + (to.width - width) * x,
      height: to.height,
      textWidth: to.width,
      tone,
    };
  });
  const targetStyle = useAnimatedStyle(() => ({
    opacity: progress.get() < 0 || geometry.get() ? 0 : 1,
  }));
  const surfaceStyle = useAnimatedStyle(() => {
    const box = geometry.get();
    if (!box) return { opacity: 0 };
    return {
      opacity: 1,
      left: box.left,
      top: box.top,
      width: box.width,
      height: box.height,
      backgroundColor: interpolateColor(box.tone, [0, 1], [startColor, bubble]),
    };
  });
  const contentStyle = useAnimatedStyle(() => ({ width: geometry.get()?.textWidth ?? 0 }));

  const finish = useCallback(
    (id: MessageId) => setFlight((current) => (current?.messageId === id ? null : current)),
    [],
  );
  // A rejected send or an offscreen virtual row may never lay out.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expire a pending handoff if no native view mounts
  useEffect(() => {
    if (!flight) return;
    const expiry = setTimeout(() => {
      progress.set(1);
      finish(flight.messageId);
    }, SEND_DURATION_MS * 2);
    return () => clearTimeout(expiry);
  }, [finish, flight, progress]);

  const start = (origin: SendOrigin, messageId: MessageId, text: string) => {
    progress.set(-1);
    setFlight({ ...origin, messageId, text });
  };
  const onLayout = () => {
    if (!flight || progress.get() >= 0) return;
    const { messageId } = flight;
    progress.set(0);
    progress.set(
      withTiming(
        1,
        { duration: SEND_DURATION_MS, easing: Easing.linear, reduceMotion: ReduceMotion.System },
        (done) => {
          if (done) scheduleOnRN(finish, messageId);
        },
      ),
    );
  };
  return {
    start,
    destination: flight
      ? { messageId: flight.messageId, ref: target, style: targetStyle, onLayout }
      : null,
    overlay: flight ? (
      <Animated.View
        ref={overlay}
        collapsable={false}
        pointerEvents="none"
        accessibilityElementsHidden
        style={StyleSheet.absoluteFill}
      >
        <Animated.View
          className="absolute overflow-hidden rounded-[20px]"
          style={[consoleStyle?.userBubble, surfaceStyle]}
        >
          <Animated.View className="px-3.5 py-2.5" style={contentStyle}>
            <Text
              allowFontScaling={false}
              style={{ ...body, color: ink, fontFamily: fontFamilies.regular }}
            >
              {flight.text}
            </Text>
          </Animated.View>
        </Animated.View>
      </Animated.View>
    ) : null,
  };
}
