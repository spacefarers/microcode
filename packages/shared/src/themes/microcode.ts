// microcode: fork-owned default theme. Warm ivory and warm near-black neutrals with an ember
// accent; text roles clear WCAG AA (4.5:1) on the surfaces they sit on, including button text
// on the accent, and icon/status roles clear 3:1. Syntax colors also clear 4.5:1 on tinted diff
// lines. Hex only, because Electron and React Native read some of these colors as-is.
import { PRODUCT_NAME } from "../productIdentity.ts";
import type { MobileThemeVariables } from "../mobileTheme.ts";
import type { ThemeDefinition, ThemeSyntax } from "../themePalettes.ts";

/** The fork's default theme on web, desktop and both mobile clients. */
export const MICROCODE_THEME_ID = "microcode" as const;

const LIGHT_SYNTAX: ThemeSyntax = {
  foreground: { color: "#1f1e1b" },
  comment: { color: "#645e53", font_style: "italic" },
  string: { color: "#4d6726" },
  "string.escape": { color: "#24695e" },
  "string.regex": { color: "#24695e" },
  number: { color: "#8a4f06" },
  boolean: { color: "#8a4f06" },
  constant: { color: "#8a4f06" },
  keyword: { color: "#9f4027" },
  "keyword.declaration": { color: "#9f4027" },
  operator: { color: "#625e55" },
  punctuation: { color: "#625e55" },
  function: { color: "#2d5f7c" },
  type: { color: "#7a4a73" },
  namespace: { color: "#7a4a73" },
  property: { color: "#46606e" },
  variable: { color: "#1f1e1b" },
  tag: { color: "#9f4027" },
  attribute: { color: "#8a4f06" },
  title: { color: "#9f4027", font_weight: 700 },
};

const DARK_SYNTAX: ThemeSyntax = {
  foreground: { color: "#ece8df" },
  comment: { color: "#a29c90", font_style: "italic" },
  string: { color: "#a8c08a" },
  "string.escape": { color: "#8cc7b8" },
  "string.regex": { color: "#8cc7b8" },
  number: { color: "#e3b06a" },
  boolean: { color: "#e3b06a" },
  constant: { color: "#e3b06a" },
  keyword: { color: "#e0896a" },
  "keyword.declaration": { color: "#e0896a" },
  operator: { color: "#b3ac9f" },
  punctuation: { color: "#a29c90" },
  function: { color: "#8fb8cc" },
  type: { color: "#c9a2c2" },
  namespace: { color: "#c9a2c2" },
  property: { color: "#a9bfc9" },
  variable: { color: "#ece8df" },
  tag: { color: "#e0896a" },
  attribute: { color: "#e3b06a" },
  title: { color: "#e0896a", font_weight: 700 },
};

/** One shadow layer, in the shape React Native's `boxShadow` array takes. */
export interface MicrocodeConsoleShadow {
  readonly offsetX: number;
  readonly offsetY: number;
  readonly blurRadius: number;
  readonly spreadDistance: number;
  readonly color: string;
  readonly inset?: boolean;
}

export type MicrocodeConsoleShadows = ReadonlyArray<MicrocodeConsoleShadow>;

/** Console look tokens for one appearance. Web reads them as `--mc-*`, mobile as style objects. */
export interface MicrocodeConsoleTokens {
  readonly ember: string;
  readonly slab: string;
  readonly hairline: string;
  readonly hairlineStrong: string;
  readonly hairlineFocus: string;
  readonly promptHairline: string;
  readonly chipSurface: string;
  readonly disabledSendSurface: string;
  readonly focusHalo: MicrocodeConsoleShadows;
  readonly lift1: MicrocodeConsoleShadows;
  readonly lift2: MicrocodeConsoleShadows;
  readonly lift3: MicrocodeConsoleShadows;
  readonly highlight: MicrocodeConsoleShadows;
  /** The send button's glow and top sheen. */
  readonly emberLift: MicrocodeConsoleShadows;
  /** Code blocks: a recessed slab on the canvas. */
  readonly codeSlab: string;
}

const rgba = (rgb: string, alpha: number) => `rgba(${rgb}, ${alpha})`;
const shadow = (
  offsetY: number,
  blurRadius: number,
  spreadDistance: number,
  color: string,
  inset?: boolean,
): MicrocodeConsoleShadow => ({
  offsetX: 0,
  offsetY,
  blurRadius,
  spreadDistance,
  color,
  ...(inset ? { inset } : {}),
});

const LIGHT_INK = "48, 36, 20";
const DARK_INK = "0, 0, 0";
const DARK_HAIRLINE = "255, 248, 235";
const LIGHT_EMBER = { hex: "#b54d24", rgb: "181, 77, 36" };
const DARK_EMBER = { hex: "#e07b4c", rgb: "224, 123, 76" };
const emberLift = (ember: string) => [
  shadow(1, 2, 0, rgba(ember, 0.28)),
  shadow(3, 8, -3, rgba(ember, 0.34)),
  shadow(1, 0, 0, rgba("255, 255, 255", 0.18), true),
];

export const MICROCODE_CONSOLE: Readonly<Record<"light" | "dark", MicrocodeConsoleTokens>> = {
  light: {
    ember: LIGHT_EMBER.hex,
    slab: "#fffefa",
    hairline: rgba(LIGHT_INK, 0.08),
    hairlineStrong: rgba(LIGHT_INK, 0.125),
    hairlineFocus: rgba(LIGHT_INK, 0.22),
    promptHairline: rgba(LIGHT_EMBER.rgb, 0.19),
    chipSurface: rgba(LIGHT_INK, 0.032),
    disabledSendSurface: rgba(LIGHT_INK, 0.065),
    focusHalo: [shadow(0, 0, 3, rgba(LIGHT_EMBER.rgb, 0.06))],
    lift1: [shadow(1, 2, 0, rgba(LIGHT_INK, 0.03)), shadow(2, 6, -2, rgba(LIGHT_INK, 0.04))],
    lift2: [
      shadow(1, 2, 0, rgba(LIGHT_INK, 0.03)),
      shadow(4, 12, -4, rgba(LIGHT_INK, 0.06)),
      shadow(12, 24, -12, rgba(LIGHT_INK, 0.065)),
    ],
    lift3: [
      shadow(1, 2, 0, rgba(LIGHT_INK, 0.03)),
      shadow(6, 16, -6, rgba(LIGHT_INK, 0.06)),
      shadow(18, 36, -16, rgba(LIGHT_INK, 0.09)),
    ],
    highlight: [],
    emberLift: emberLift(LIGHT_EMBER.rgb),
    codeSlab: "#f5f2eb",
  },
  dark: {
    ember: DARK_EMBER.hex,
    slab: "#22211d",
    hairline: rgba(DARK_HAIRLINE, 0.07),
    hairlineStrong: rgba(DARK_HAIRLINE, 0.105),
    hairlineFocus: rgba(DARK_HAIRLINE, 0.19),
    promptHairline: rgba(DARK_EMBER.rgb, 0.22),
    chipSurface: rgba(DARK_HAIRLINE, 0.04),
    disabledSendSurface: rgba(DARK_HAIRLINE, 0.075),
    focusHalo: [shadow(0, 0, 3, rgba(DARK_EMBER.rgb, 0.075))],
    lift1: [shadow(1, 2, 0, rgba(DARK_INK, 0.34))],
    lift2: [shadow(1, 2, 0, rgba(DARK_INK, 0.38)), shadow(8, 20, -10, rgba(DARK_INK, 0.48))],
    lift3: [
      shadow(1, 2, 0, rgba(DARK_INK, 0.4)),
      shadow(6, 16, -6, rgba(DARK_INK, 0.44)),
      shadow(18, 38, -16, rgba(DARK_INK, 0.58)),
    ],
    highlight: [shadow(1, 0, 0, rgba(DARK_HAIRLINE, 0.065), true)],
    emberLift: emberLift(DARK_EMBER.rgb),
    codeSlab: "#191815",
  },
};

/** Console shapes, shared by both appearances (CSS pixels on web, points on mobile). */
export const MICROCODE_CONSOLE_SHAPE = {
  composerRadius: 20,
  sendButtonRadius: 12,
  promptRadius: 15,
  chipRadius: 10,
  codeBlockRadius: 12,
  popoverRadius: 14,
  /** The selected sidebar row's ember marker: inset from the row's top and bottom, and width. */
  markerInset: 10,
  markerWidth: 2.5,
} as const;

/** Mobile theme variables the Console look replaces (merged in getMobileThemeVariables). */
export const MICROCODE_MOBILE_VARIABLES: Readonly<
  Record<"light" | "dark", Partial<MobileThemeVariables>>
> = {
  light: mobileVariables(MICROCODE_CONSOLE.light),
  dark: mobileVariables(MICROCODE_CONSOLE.dark),
};

function mobileVariables(tokens: MicrocodeConsoleTokens): Partial<MobileThemeVariables> {
  return {
    "--color-md-code-bg": tokens.codeSlab,
    "--color-composer-surface": tokens.slab,
    "--color-composer-border": tokens.hairlineStrong,
  };
}

const cssLength = (value: number) => (value === 0 ? "0" : `${value}px`);

// A shadow variable sits inside comma lists, so an empty one must still be a valid layer.
function cssShadows(layers: MicrocodeConsoleShadows): string {
  if (layers.length === 0) return "0 0 0 0 transparent";
  return layers
    .map((layer) =>
      [
        layer.inset ? "inset" : null,
        cssLength(layer.offsetX),
        cssLength(layer.offsetY),
        cssLength(layer.blurRadius),
        layer.spreadDistance === 0 ? null : cssLength(layer.spreadDistance),
        layer.color,
      ]
        .filter((part) => part !== null)
        .join(" "),
    )
    .join(", ");
}

function cssConsoleVariables(tokens: MicrocodeConsoleTokens): string {
  return [
    `  --mc-ember: ${tokens.ember};`,
    `  --mc-slab: ${tokens.slab};`,
    `  --mc-hairline: ${tokens.hairline};`,
    `  --mc-hairline-strong: ${tokens.hairlineStrong};`,
    `  --mc-hairline-focus: ${tokens.hairlineFocus};`,
    `  --mc-prompt-hairline: ${tokens.promptHairline};`,
    `  --mc-focus-halo: ${cssShadows(tokens.focusHalo)};`,
    `  --mc-lift-1: ${cssShadows(tokens.lift1)};`,
    `  --mc-lift-2: ${cssShadows(tokens.lift2)};`,
    `  --mc-lift-3: ${cssShadows(tokens.lift3)};`,
    `  --mc-highlight: ${cssShadows(tokens.highlight)};`,
    `  --mc-ember-lift: ${cssShadows(tokens.emberLift)};`,
  ].join("\n");
}

// Fonts ship from apps/web/src/microcodeFonts.ts; user font settings are inline, so they still win.
// Console look: raised composer slab, one shadow scale (--mc-lift-*), mono for machine-ish chrome.
// `:root.dark` is needed to beat index.css's dark status colors. Diff colors follow the theme
// only in the default red-green scheme; blue-orange keeps its own.
const MICROCODE_CSS = `
:root {
  --font-sans: "Public Sans Variable", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
  --font-mono: "JetBrains Mono Variable", "SF Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace;
  --radius: 0.375rem;
  --chat-composer-surface: var(--mc-slab);
${cssConsoleVariables(MICROCODE_CONSOLE.light)}
}
:root,
:root.dark {
  --success: light-dark(#448a48, #5a9f5d);
  --success-foreground: light-dark(#326d36, #88cf8a);
  --info: light-dark(#3d7ca0, #70aac9);
  --info-foreground: light-dark(#2b617f, #93c2da);
}
:root:not([data-diff-color-scheme="blue-orange"]) {
  --diff-addition-foreground: var(--success-foreground);
  --diff-deletion-foreground: var(--error-foreground);
  --diffs-addition-color-override: var(--diff-addition);
  --diffs-deletion-color-override: var(--diff-deletion);
  --trees-status-added-override: var(--diff-addition-foreground);
  --trees-status-deleted-override: var(--diff-deletion-foreground);
  --trees-status-untracked-override: var(--diff-addition-foreground);
  --trees-git-added-color-override: var(--diff-addition-foreground);
  --trees-git-deleted-color-override: var(--diff-deletion-foreground);
  --trees-git-untracked-color-override: var(--diff-addition-foreground);
}
::selection {
  background-color: color-mix(in srgb, var(--primary) 24%, transparent);
}
:root.dark {
${cssConsoleVariables(MICROCODE_CONSOLE.dark)}
}

/* Composer: a raised slab with a hairline and a long soft shadow; focus adds a faint ember halo. */
:root [data-slot="composer-shell"]::before {
  background-color: var(--chat-composer-surface);
}
:root [data-slot="composer-host"] {
  border-radius: ${MICROCODE_CONSOLE_SHAPE.composerRadius}px;
  transition: box-shadow 160ms ease-out;
}
:root [data-slot="composer-shell"]::before,
:root [data-slot="composer-host"] [data-chat-composer-main-surface],
:root [data-slot="composer-host"] [data-chat-composer-surface] {
  border-radius: ${MICROCODE_CONSOLE_SHAPE.composerRadius}px;
}
/* Without a banner the host is the slab; with one attached, the main surface is (the banner stays flat). */
:root [data-slot="composer-shell"]:not(:has([data-composer-banner-surface="attached"])) [data-slot="composer-host"],
:root [data-slot="composer-shell"]:has([data-composer-banner-surface="attached"]) [data-chat-composer-main-surface] {
  background-color: transparent;
  box-shadow: var(--mc-lift-3);
  transition: box-shadow 160ms ease-out;
}
:root [data-slot="composer-shell"]:has([data-composer-banner-surface="attached"]) [data-chat-composer-main-surface] {
  background-color: var(--chat-composer-surface);
}
:root [data-slot="composer-shell"]:not(:has([data-composer-banner-surface="attached"])) [data-slot="composer-host"]:focus-within,
:root [data-slot="composer-shell"]:has([data-composer-banner-surface="attached"]) [data-chat-composer-main-surface]:focus-within {
  box-shadow: var(--mc-focus-halo), var(--mc-lift-3);
}
:root [data-slot="composer-host"]::after,
:root [data-slot="composer-shell"]:has([data-composer-banner-surface="attached"]) [data-chat-composer-main-surface]::after {
  border-color: var(--mc-hairline-strong);
  box-shadow: var(--mc-highlight);
  transition: border-color 160ms ease-out;
}
:root [data-slot="composer-host"]:focus-within::after,
:root [data-slot="composer-shell"]:has([data-composer-banner-surface="attached"]) [data-chat-composer-main-surface]:focus-within::after {
  border-color: var(--mc-hairline-focus);
}
:root .composer-tiptap {
  caret-color: var(--mc-ember);
}
:root [data-slot="composer-host"] button[type="submit"] {
  border-radius: ${MICROCODE_CONSOLE_SHAPE.sendButtonRadius}px;
}
:root [data-slot="composer-host"] button[type="submit"]:enabled {
  box-shadow: var(--mc-ember-lift);
}
/* The whole model chip (model name and effort) in mono, so it never mixes faces. */
:root [data-chat-provider-model-picker] {
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 500;
  letter-spacing: -0.01em;
}

/* User message: architectural ember-whisper prompt card without muddy drop shadow. The hairline is
   inset because timeline rows clip at the bubble's edges. */
:root [data-user-message-bubble=""] {
  border-radius: ${MICROCODE_CONSOLE_SHAPE.promptRadius}px;
  box-shadow: inset 0 0 0 1px var(--mc-prompt-hairline), var(--mc-highlight);
}

/* Header: unify menu and toolbar triggers with the quiet ghost toggle buttons. */
:root[data-theme-id] [data-chat-header] [data-slot="menu-trigger"],
:root[data-theme-id] [data-chat-header] [data-toolbar-control] {
  background-color: transparent;
  border-color: transparent;
  border-radius: 7px;
  box-shadow: none;
}
:root[data-theme-id] [data-chat-header] [data-slot="menu-trigger"]:hover,
:root[data-theme-id] [data-chat-header] [data-slot="menu-trigger"][data-pressed],
:root[data-theme-id] [data-chat-header] [data-toolbar-control]:hover,
:root[data-theme-id] [data-chat-header] [data-toolbar-control][data-pressed] {
  background-color: var(--toolbar-control-hover);
  border-color: transparent;
}
:root [data-chat-header] nav[aria-label="Thread breadcrumb"] h2 {
  letter-spacing: -0.012em;
}

/* Conversation prose: refined editorial typography, inline code, tables, and activity rail. */
:root .chat-markdown h1,
:root .chat-markdown h2,
:root .chat-markdown h3 {
  letter-spacing: -0.02em;
}
:root .chat-markdown code[data-inline-code] {
  border: 1px solid var(--mc-hairline);
  border-radius: 5px;
  padding: 0.08em 0.36em;
  font-size: 0.85em;
}
:root .chat-markdown blockquote {
  border-left: 2px solid color-mix(in srgb, var(--mc-ember) 52%, transparent);
  color: var(--muted-foreground);
}
:root .chat-markdown hr {
  border-color: var(--mc-hairline);
}
:root .chat-markdown table {
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}
:root .chat-markdown thead th {
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted-foreground);
  border-bottom: 1px solid var(--mc-hairline-strong);
  padding-top: 0.5rem;
  padding-bottom: 0.5rem;
}
:root .chat-markdown tbody td {
  border-bottom: 1px solid var(--mc-hairline);
  padding-top: 0.55rem;
  padding-bottom: 0.55rem;
}
:root .chat-markdown tbody tr:last-child td {
  border-bottom-color: transparent;
}
:root .chat-markdown tbody tr:hover td {
  background-color: color-mix(in srgb, var(--foreground) 2.5%, transparent);
}

/* Turn headers (live & settled): quiet inline hairline instead of a heavy bottom divider. */
:root [data-timeline-row-kind="turn-fold"] > div,
:root [data-timeline-row-kind="working"] > div {
  border-bottom-color: transparent;
  padding-bottom: 0.25rem;
}
:root [data-timeline-row-kind="working"] > div > div {
  align-items: center;
}
:root [data-timeline-row-kind="turn-fold"] > div > div::after,
:root [data-timeline-row-kind="working"] > div > div:not(:has(.ml-auto))::after {
  content: "";
  flex: 1 1 auto;
  height: 1px;
  align-self: center;
  margin-left: 0.5rem;
  background: linear-gradient(to right, var(--mc-hairline), transparent);
  pointer-events: none;
}

/* Code blocks: a calm recessed slab with a crisp hairline header divider. */
:root[data-theme-id] .chat-markdown .chat-markdown-codeblock {
  border-radius: ${MICROCODE_CONSOLE_SHAPE.codeBlockRadius}px;
  border-color: var(--mc-hairline);
  background-color: ${MICROCODE_CONSOLE.light.codeSlab};
  box-shadow: var(--mc-highlight);
}
:root.dark[data-theme-id] .chat-markdown .chat-markdown-codeblock {
  background-color: ${MICROCODE_CONSOLE.dark.codeSlab};
}
:root[data-theme-id] .chat-markdown .chat-markdown-codeblock-header {
  padding-top: 0.375rem;
  padding-bottom: 0.375rem;
  border-bottom: 1px solid var(--mc-hairline);
  background-color: color-mix(in srgb, var(--foreground) 2.2%, transparent);
}

/* Right-hand context card: frosted and calm so it never competes with the thread. */
:root [data-thread-details-card] {
  background-color: color-mix(in srgb, var(--mc-slab) 84%, transparent);
  backdrop-filter: blur(16px);
  border-color: var(--mc-hairline);
  box-shadow: var(--mc-lift-1), var(--mc-highlight);
}
:root [data-slot="popover-popup"],
:root [data-slot="menu-popup"],
:root [data-slot="select-popup"],
:root [data-slot="combobox-popup"] {
  border-radius: ${MICROCODE_CONSOLE_SHAPE.popoverRadius}px;
  box-shadow: 0 0 0 1px var(--mc-hairline), var(--mc-lift-3), var(--mc-highlight);
}
:root [data-slot="popover-popup"] [data-slot="popover-viewport"] {
  border-radius: ${MICROCODE_CONSOLE_SHAPE.popoverRadius - 1}px;
}

/* Sidebar: calm cards, inset ember pill on the active thread, recessed search, and grounded dock. */
:root [data-testid="sidebar-row-card"] {
  border-radius: 10px;
  transition: background-color 120ms ease-out, box-shadow 120ms ease-out;
}
:root [data-testid="sidebar-row-card"][aria-current="page"] {
  background-color: var(--mc-slab);
  box-shadow: 0 0 0 1px var(--mc-hairline), var(--mc-lift-1), var(--mc-highlight);
}
:root [data-testid="sidebar-row-card"][aria-current="page"]::before {
  content: "";
  position: absolute;
  left: 0;
  top: ${MICROCODE_CONSOLE_SHAPE.markerInset}px;
  bottom: ${MICROCODE_CONSOLE_SHAPE.markerInset}px;
  width: ${MICROCODE_CONSOLE_SHAPE.markerWidth}px;
  border-radius: 0 999px 999px 0;
  background-color: var(--mc-ember);
  pointer-events: none;
}
:root [data-slot="sidebar-inner"] div:has(> [data-slot="input-control"] > [role="combobox"][aria-label="Search threads"]) {
  border-radius: 8px;
  background-color: color-mix(in srgb, var(--sidebar-foreground) 4.5%, transparent);
  transition: background-color 140ms ease-out, box-shadow 140ms ease-out;
}
:root [data-slot="sidebar-inner"] div:has(> [data-slot="input-control"] > [role="combobox"][aria-label="Search threads"]):focus-within {
  background-color: var(--mc-slab);
  box-shadow: 0 0 0 1px var(--mc-hairline-strong);
}
:root [data-slot="sidebar-footer"] {
  border-top: 1px solid var(--mc-hairline);
  padding-top: 0.5rem;
}

/* Machine-ish chrome in mono: timestamps, project labels, turn timings. The class selectors
   follow upstream markup; if it changes they fall back to the sans face, nothing breaks. */
:root [data-testid="sidebar-row-card"] [class*="sidebar-status-slot"],
:root [data-testid="sidebar-row-card"] .text-secondary-label.text-xs:not(:has(*)),
:root [data-timeline-row-kind="turn-fold"] button,
:root [data-timeline-row-kind="working"] > div > div > span,
:root [data-timeline-row-kind="working"] > div > div > button {
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: -0.01em;
  font-variant-numeric: tabular-nums;
}
:root [data-testid="sidebar-attention-rail"] > button,
:root [data-testid="sidebar-bots"] > button,
:root [data-testid="sidebar-working-header"] button,
:root [data-testid="sidebar-snoozed-header"] button,
:root [data-testid="sidebar-settled-header"] button {
  font-family: var(--font-mono);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  font-variant-numeric: tabular-nums;
}
`;

export const MICROCODE_THEME: ThemeDefinition = {
  id: MICROCODE_THEME_ID,
  label: PRODUCT_NAME,
  appearance: "light",
  colors: {
    canvas: "#f8f6f1",
    chrome: "#f8f6f1",
    toolbar: "#f8f6f1",
    toolbarForeground: "#191815",
    toolbarBorder: "#e5e0d6",
    toolbarControl: "#fffefa",
    toolbarControlForeground: "#191815",
    toolbarControlHover: "#eeeae0",
    surface: "#fffefa",
    surfaceRaised: "#f0ede6",
    surfaceOverlay: "#fffefa",
    text: "#191815",
    textMuted: "#666158",
    border: "#e3ded3",
    input: "#d6d0c4",
    focus: "#b54d24",
    accent: "#b54d24",
    accentForeground: "#fffefa",
    secondary: "#eeeae0",
    secondaryForeground: "#191815",
    muted: "#f1eee7",
    mutedForeground: "#666158",
    placeholder: "#807a6f",
    secondaryLabel: "#666158",
    iconMuted: "#767066",
    error: "#c42f45",
    errorForeground: "#a3283a",
    errorSurface: "#f8e4e4",
    warning: "#b97a13",
    warningForeground: "#8a5a0b",
    warningSurface: "#f7edd6",
    update: "#b54d24",
    updateForeground: "#8f3b1b",
    updateSurface: "#f4e3d7",
    accentSurface: "#efe6db",
    accentSurfaceForeground: "#191815",
    messageSurface: "#f2ece3",
    messageForeground: "#191815",
    messageAction: "#b54d24",
    messageActionForeground: "#fffefa",
    messageActionHover: "#9e411d",
    codeBackground: "#f1eee7",
    codeForeground: "#191815",
    searchMatchBackground: "#f5dc8a",
    searchMatchForeground: "#191815",
    searchMatchActiveBackground: "#e3a33a",
    searchMatchActiveForeground: "#191815",
    sidebar: "#f1eee7",
    sidebarForeground: "#191815",
    sidebarMutedForeground: "#605b52",
    sidebarControlSurface: "#e7e2d7",
    sidebarRowHover: "#e9e5dc",
    sidebarRowActive: "#e5e0d6",
    sidebarRowSelected: "#e1dbd0",
    sidebarBorder: "#e3ded3",
    terminalBackground: "#fbf9f4",
    terminalForeground: "#191815",
    terminalCursor: "#b54d24",
    terminalSelection: "#e9ddd0",
    terminalScrollbar: "#cfc9bd",
    terminalScrollbarHover: "#b5aea1",
  },
  variants: {
    dark: {
      canvas: "#131210",
      chrome: "#131210",
      toolbar: "#131210",
      toolbarForeground: "#f0ece3",
      toolbarBorder: "#292723",
      toolbarControl: "#1d1c19",
      toolbarControlForeground: "#f0ece3",
      toolbarControlHover: "#262521",
      surface: "#1d1c19",
      surfaceRaised: "#252420",
      surfaceOverlay: "#252420",
      text: "#f0ece3",
      textMuted: "#a39d91",
      border: "#2f2d28",
      input: "#3c3933",
      focus: "#e07b4c",
      accent: "#e07b4c",
      accentForeground: "#131210",
      secondary: "#252420",
      secondaryForeground: "#f0ece3",
      muted: "#24231f",
      mutedForeground: "#a39d91",
      placeholder: "#948e82",
      secondaryLabel: "#a39d91",
      iconMuted: "#918b80",
      error: "#e8505f",
      errorForeground: "#f48a92",
      errorSurface: "#3a1e22",
      warning: "#e3a33a",
      warningForeground: "#f0c06a",
      warningSurface: "#352a17",
      update: "#e07b4c",
      updateForeground: "#f1a683",
      updateSurface: "#3a251b",
      accentSurface: "#322821",
      accentSurfaceForeground: "#f0ece3",
      messageSurface: "#26231f",
      messageForeground: "#f0ece3",
      messageAction: "#e07b4c",
      messageActionForeground: "#131210",
      messageActionHover: "#e98f64",
      codeBackground: "#1b1a17",
      codeForeground: "#f0ece3",
      searchMatchBackground: "#6b5420",
      searchMatchForeground: "#f8f6f1",
      searchMatchActiveBackground: "#e3a33a",
      searchMatchActiveForeground: "#131210",
      sidebar: "#0f0e0c",
      sidebarForeground: "#f0ece3",
      sidebarMutedForeground: "#9e988c",
      sidebarControlSurface: "#1d1c19",
      sidebarRowHover: "#1c1b18",
      sidebarRowActive: "#272521",
      sidebarRowSelected: "#2e2c27",
      sidebarBorder: "#262420",
      terminalBackground: "#11100e",
      terminalForeground: "#f0ece3",
      terminalCursor: "#e07b4c",
      terminalSelection: "#3d3129",
      terminalScrollbar: "#48453f",
      terminalScrollbarHover: "#5e5a53",
    },
  },
  syntax: { light: LIGHT_SYNTAX, dark: DARK_SYNTAX },
  sidebarArtwork: false,
  css: MICROCODE_CSS,
};
