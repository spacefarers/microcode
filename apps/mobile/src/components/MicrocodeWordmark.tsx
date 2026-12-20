import { PRODUCT_NAME } from "@t3tools/shared/productIdentity";
import { View } from "react-native";

import { AppText as Text } from "./ui/AppText";

// microcode: Microcode's wordmark, the product name in lowercase in the mono face followed by a
// block cursor in the accent (assets/microcode/wordmark-on-*.svg). It replaces upstream's
// mark-plus-"Code" lockup. The cursor is sized from the font: an x-height tall, a quarter em wide.
export function MicrocodeWordmark(props: {
  readonly fontSize: number;
  readonly allowFontScaling?: boolean;
  readonly maxFontSizeMultiplier?: number;
}) {
  return (
    <View className="flex-row items-baseline">
      <Text
        allowFontScaling={props.allowFontScaling}
        maxFontSizeMultiplier={props.maxFontSizeMultiplier}
        className="font-mono font-medium text-foreground"
        style={{ fontSize: props.fontSize, letterSpacing: -0.02 * props.fontSize }}
      >
        {PRODUCT_NAME.toLowerCase()}
      </Text>
      <View
        aria-hidden
        className="bg-primary"
        style={{
          height: 0.5 * props.fontSize,
          marginLeft: 0.1 * props.fontSize,
          width: 0.25 * props.fontSize,
        }}
      />
    </View>
  );
}
