import { PRODUCT_NAME } from "@t3tools/shared/productIdentity";
import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);

// microcode: the Microcode glyph ("µ" and a block cursor), drawn by scripts/fork/brand/mark.ts.
// `height` is the x-height, so a "Code" label beside it lines up; the µ's stem descends below.
// The canvas adds the descender's depth above and below and negative margins take it back out
// of layout, because a native Svg clips what it draws outside its bounds.
const X_HEIGHT = 37;
const DESCENDER = 14;

export function T3Wordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  const unit = props.height / X_HEIGHT;
  return (
    <Svg
      accessibilityLabel={PRODUCT_NAME}
      height={(X_HEIGHT + 2 * DESCENDER) * unit}
      width={60 * unit}
      viewBox={`0 ${-DESCENDER} 60 ${X_HEIGHT + 2 * DESCENDER}`}
      style={{ marginVertical: -DESCENDER * unit }}
    >
      <ThemedPath
        d="M0 0H9V51H0ZM26 0H35V37H26ZM9 19.5A8.5 8.5 0 0 0 26 19.5H35A17.5 17.5 0 0 1 0 19.5ZM26 30H39V37H26ZM46 0H60V37H46Z"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
    </Svg>
  );
}
