// microcode: the Microcode theme's Console look on mobile surfaces. Every value comes from
// MICROCODE_CONSOLE in packages/shared/src/themes/microcode.ts, which the web CSS reads too.
// Other themes get null, so their surfaces stay exactly upstream's.
import { MICROCODE_THEME_ID } from "@t3tools/shared/themePalettes";
import { createElement } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";

import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import {
  MICROCODE_CONSOLE,
  MICROCODE_CONSOLE_SHAPE,
  type MicrocodeConsoleShadows,
  type MicrocodeConsoleTokens,
} from "../lib/mobileTheme";
import { CONSOLE_FONT_FAMILIES } from "./consoleFonts";

// The composer animates its height and iOS rebuilds every shadow layer each frame, so it drops
// lift-3's faint contact layer.
const COMPOSER_SHADOW_LAYERS = 3;
// Web's send button is 32px tall; mobile scales its radius to the control's size.
const WEB_SEND_BUTTON_HEIGHT = 32;

const ring = (color: string): MicrocodeConsoleShadows => [
  { offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 1, color },
];

function createConsoleStyle(tokens: MicrocodeConsoleTokens) {
  const composerLift = tokens.lift3.slice(-COMPOSER_SHADOW_LAYERS);
  return {
    ember: tokens.ember,
    composer: {
      borderRadius: MICROCODE_CONSOLE_SHAPE.composerRadius,
      surface: {
        backgroundColor: tokens.slab,
        borderWidth: 1,
        borderColor: tokens.hairlineStrong,
      } satisfies ViewStyle,
      focusedBorderColor: tokens.hairlineFocus,
      boxShadow: composerLift,
      focusedBoxShadow: [...tokens.focusHalo, ...composerLift],
    },
    sendButton: (size: number, glowing: boolean): ViewStyle => ({
      borderRadius: Math.round(
        (size * MICROCODE_CONSOLE_SHAPE.sendButtonRadius) / WEB_SEND_BUTTON_HEIGHT,
      ),
      boxShadow: glowing ? tokens.emberLift : undefined,
    }),
    disabledSendSurface: {
      backgroundColor: tokens.disabledSendSurface,
    } satisfies ViewStyle,
    userBubble: {
      borderRadius: MICROCODE_CONSOLE_SHAPE.promptRadius,
      borderWidth: 1,
      borderColor: tokens.promptHairline,
      boxShadow: tokens.highlight,
    } satisfies ViewStyle,
    groupedCard: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: tokens.hairline,
    } satisfies ViewStyle,
    chip: {
      borderRadius: MICROCODE_CONSOLE_SHAPE.chipRadius,
      surface: {
        borderRadius: MICROCODE_CONSOLE_SHAPE.chipRadius,
        backgroundColor: tokens.chipSurface,
        borderWidth: 1,
        borderColor: tokens.hairlineStrong,
      } satisfies ViewStyle,
      selectedSurface: {
        borderRadius: MICROCODE_CONSOLE_SHAPE.chipRadius,
        borderWidth: 1,
        borderColor: tokens.ember,
      } satisfies ViewStyle,
      textClassName: "font-chrome text-2xs tracking-[-0.1px]",
    },
    rowDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: tokens.hairline,
      marginLeft: 52,
      marginRight: 20,
    } satisfies ViewStyle,
    turnFoldRule: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: tokens.hairline,
      flex: 1,
    } satisfies ViewStyle,
    readTitleClassName: "text-foreground/82",
    codeBlock: {
      borderRadius: MICROCODE_CONSOLE_SHAPE.codeBlockRadius,
      borderColor: tokens.hairline,
      boxShadow: tokens.highlight,
    } satisfies ViewStyle,
    popover: {
      borderRadius: MICROCODE_CONSOLE_SHAPE.popoverRadius,
      backgroundColor: tokens.slab,
      boxShadow: [...ring(tokens.hairline), ...tokens.lift3, ...tokens.highlight],
    } satisfies ViewStyle,
    selectedRow: {
      backgroundColor: tokens.slab,
      // A row's container clips it, so the ring and lift go on the container.
      containerStyle: {
        boxShadow: [...ring(tokens.hairline), ...tokens.lift1],
      } satisfies ViewStyle,
      cardStyle: { backgroundColor: tokens.slab, boxShadow: tokens.highlight } satisfies ViewStyle,
    },
    /** Machine-ish labels (times, timings) in the chrome face. */
    chromeClassName: "font-chrome",
    /** The model chip, in one face like web's. */
    chipClassName: {
      regular: "font-chrome text-2xs tracking-[-0.12px]",
      large: "font-chrome text-sm tracking-[-0.14px]",
    },
    /** The Archived shelf header, uppercase like web's sidebar. */
    shelfHeaderClassName: "font-chrome text-3xs uppercase tracking-[0.66px]",
  };
}

export type ConsoleStyle = ReturnType<typeof createConsoleStyle>;

const CONSOLE_STYLES = {
  light: createConsoleStyle(MICROCODE_CONSOLE.light),
  dark: createConsoleStyle(MICROCODE_CONSOLE.dark),
};

/** The Console look for the active appearance, or null when another theme is active. */
export function useConsoleStyle(): ConsoleStyle | null {
  const { themeId, themeAppearance } = useAppearancePreferences();
  return themeId === MICROCODE_THEME_ID ? CONSOLE_STYLES[themeAppearance] : null;
}

interface RowAppearance {
  readonly style: ViewStyle | undefined;
  readonly cardStyle: ViewStyle | undefined;
  readonly swipeContainerStyle: ViewStyle | undefined;
  readonly providerIconSurfaceColor: string;
}

/** A selected sidebar row becomes a small raised slab, as on web. */
export function useConsoleRowAppearance<T extends RowAppearance>(
  appearance: T,
  selectedInSidebar: boolean,
): T {
  const selectedRow = useConsoleStyle()?.selectedRow;
  if (!selectedRow || !selectedInSidebar) return appearance;
  return {
    ...appearance,
    style: { ...appearance.style, backgroundColor: selectedRow.backgroundColor },
    cardStyle: { ...appearance.cardStyle, ...selectedRow.cardStyle },
    swipeContainerStyle: { ...appearance.swipeContainerStyle, ...selectedRow.containerStyle },
    providerIconSurfaceColor: selectedRow.backgroundColor,
  };
}

/** The selected sidebar row's short ember marker; render it inside the row's clip. */
export function ConsoleSelectedMarker(props: { readonly visible: boolean }) {
  const ember = useConsoleStyle()?.ember;
  if (!ember || !props.visible) return null;
  const { markerInset, markerWidth } = MICROCODE_CONSOLE_SHAPE;
  return createElement(View, {
    style: {
      position: "absolute",
      left: 0,
      top: markerInset,
      bottom: markerInset,
      width: markerWidth,
      borderTopRightRadius: markerWidth,
      borderBottomRightRadius: markerWidth,
      backgroundColor: ember,
      pointerEvents: "none",
    },
  });
}

// Lowercase midline (descender plus half the x-height) above the line bottom, in em, per UI face.
const LOWERCASE_MIDLINE_EM: Readonly<Record<string, number>> = {
  [CONSOLE_FONT_FAMILIES.regular]: 0.4835,
};

/** The active UI face's lowercase midline; faces without a measured metric use `fallback`. */
export function useLowercaseMidlineEm(fallback: number): number {
  return LOWERCASE_MIDLINE_EM[useAppearancePreferences().fontFamilies.regular] ?? fallback;
}
