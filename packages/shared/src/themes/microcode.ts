// microcode: fork-owned default theme. Warm ivory and warm near-black neutrals with an ember
// accent; text roles clear WCAG AA (4.5:1) on the surfaces they sit on, including button text
// on the accent, and icon/status roles clear 3:1. Syntax colors also clear 4.5:1 on tinted diff
// lines. Hex only, because Electron and React Native read some of these colors as-is.
import { PRODUCT_NAME } from "../productIdentity.ts";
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

// Fonts ship from apps/web/src/microcodeFonts.ts; user font settings are inline, so they still win.
// Console look: raised composer slab, one shadow scale (--mc-lift-*), mono for machine-ish chrome.
// `:root.dark` is needed to beat index.css's dark status colors. Diff colors follow the theme
// only in the default red-green scheme; blue-orange keeps its own.
const MICROCODE_CSS = `
:root {
  --font-sans: "Public Sans Variable", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
  --font-mono: "JetBrains Mono Variable", "SF Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace;
  --radius: 0.375rem;
  --mc-ink: 58 42 22;
  --mc-ember: #b04f27;
  --mc-slab: #fffdf9;
  --mc-hairline: rgb(var(--mc-ink) / 0.11);
  --mc-hairline-strong: rgb(var(--mc-ink) / 0.15);
  --mc-hairline-focus: rgb(var(--mc-ink) / 0.24);
  --mc-focus-halo: 0 0 0 3px rgb(176 79 39 / 0.055);
  --mc-lift-1: 0 1px 1px rgb(var(--mc-ink) / 0.04), 0 1px 3px -1px rgb(var(--mc-ink) / 0.06);
  --mc-lift-2: 0 1px 1px rgb(var(--mc-ink) / 0.04), 0 2px 5px -2px rgb(var(--mc-ink) / 0.07), 0 10px 24px -12px rgb(var(--mc-ink) / 0.12);
  --mc-lift-3: 0 1px 1px rgb(var(--mc-ink) / 0.05), 0 4px 10px -4px rgb(var(--mc-ink) / 0.08), 0 18px 36px -16px rgb(var(--mc-ink) / 0.15), 0 48px 88px -40px rgb(var(--mc-ink) / 0.2);
  --mc-highlight: inset 0 0 0 0 transparent;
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
}:root.dark {
  --mc-ember: #d9774a;
  --mc-slab: #2a2926;
  --mc-hairline: rgb(255 248 235 / 0.075);
  --mc-hairline-strong: rgb(255 248 235 / 0.1);
  --mc-hairline-focus: rgb(255 248 235 / 0.17);
  --mc-focus-halo: 0 0 0 0 transparent;
  --mc-lift-1: 0 1px 2px rgb(0 0 0 / 0.35);
  --mc-lift-2: 0 1px 2px rgb(0 0 0 / 0.4), 0 10px 24px -12px rgb(0 0 0 / 0.55);
  --mc-lift-3: 0 1px 2px rgb(0 0 0 / 0.45), 0 6px 14px -6px rgb(0 0 0 / 0.45), 0 24px 56px -20px rgb(0 0 0 / 0.7);
  --mc-highlight: inset 0 1px 0 0 rgb(255 248 235 / 0.06);
}

/* Composer: a raised slab with a hairline and a long soft shadow; focus adds a faint ember halo. */
:root [data-slot="composer-shell"]::before {
  background-color: var(--mc-slab);
}
:root [data-slot="composer-host"] {
  border-radius: 18px;
  transition: box-shadow 160ms ease-out;
}
:root [data-slot="composer-shell"]::before,
:root [data-slot="composer-host"] [data-chat-composer-main-surface],
:root [data-slot="composer-host"] [data-chat-composer-surface] {
  border-radius: 18px;
}
/* Without a banner the host is the slab; with one attached, the main surface is (the banner stays flat). */
:root [data-slot="composer-shell"]:not(:has([data-composer-banner-surface="attached"])) [data-slot="composer-host"],
:root [data-slot="composer-shell"]:has([data-composer-banner-surface="attached"]) [data-chat-composer-main-surface] {
  background-color: transparent;
  box-shadow: var(--mc-lift-3);
  transition: box-shadow 160ms ease-out;
}
:root [data-slot="composer-shell"]:has([data-composer-banner-surface="attached"]) [data-chat-composer-main-surface] {
  background-color: var(--mc-slab);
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
  border-radius: 10px;
}
:root [data-slot="composer-host"] button[type="submit"]:enabled {
  box-shadow: 0 1px 2px color-mix(in srgb, var(--mc-ember) 35%, transparent), 0 4px 10px -4px color-mix(in srgb, var(--mc-ember) 45%, transparent), inset 0 1px 0 rgb(255 255 255 / 0.16);
}
/* The whole model chip (model name and effort) in mono, so it never mixes faces. */
:root [data-chat-provider-model-picker] {
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 500;
  letter-spacing: -0.01em;
}

/* User message: same family of surface as the composer, lifted a touch less. */
:root [data-user-message-bubble] {
  box-shadow: 0 0 0 1px var(--mc-hairline), var(--mc-lift-1), var(--mc-highlight);
}

/* Code blocks: a lighter slab on the canvas. */
:root[data-theme-id] .chat-markdown .chat-markdown-codeblock {
  border-radius: 10px;
  border-color: var(--mc-hairline);
  background-color: #fcfaf5;
  box-shadow: var(--mc-lift-1), var(--mc-highlight);
}
:root.dark[data-theme-id] .chat-markdown .chat-markdown-codeblock {
  background-color: #1e1d1a;
}

/* Right-hand context card and floating menus share the composer's elevation scale. */
:root [data-thread-details-card] {
  border-color: var(--mc-hairline);
  box-shadow: var(--mc-lift-2), var(--mc-highlight);
}
:root [data-slot="popover-popup"],
:root [data-slot="menu-popup"],
:root [data-slot="select-popup"],
:root [data-slot="combobox-popup"] {
  border-radius: 12px;
  box-shadow: 0 0 0 1px var(--mc-hairline), var(--mc-lift-3), var(--mc-highlight);
}
:root [data-slot="popover-popup"] [data-slot="popover-viewport"] {
  border-radius: 11px;
}

/* Sidebar: the selected thread is a small raised card with a short ember marker. */
:root [data-testid="sidebar-row-card"][aria-current="page"] {
  background-color: var(--mc-slab);
  box-shadow: 0 0 0 1px var(--mc-hairline), var(--mc-lift-1), var(--mc-highlight);
}
:root [data-testid="sidebar-row-card"][aria-current="page"]::before {
  content: "";
  position: absolute;
  left: 0;
  top: 12px;
  bottom: 12px;
  width: 2px;
  border-radius: 0 2px 2px 0;
  background-color: var(--mc-ember);
  pointer-events: none;
}

/* Machine-ish chrome in mono: timestamps, project labels, turn timings. The class selectors
   follow upstream markup; if it changes they fall back to the sans face, nothing breaks. */
:root [data-testid="sidebar-row-card"] [class*="sidebar-status-slot"],
:root [data-testid="sidebar-row-card"] .text-secondary-label.text-xs:not(:has(*)),
:root [data-timeline-row-kind="turn-fold"] button {
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: -0.01em;
}
:root [data-testid="sidebar-settled-header"] button {
  font-family: var(--font-mono);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}
`;

export const MICROCODE_THEME: ThemeDefinition = {
  id: MICROCODE_THEME_ID,
  label: PRODUCT_NAME,
  appearance: "light",
  colors: {
    canvas: "#f6f3ec",
    chrome: "#f6f3ec",
    toolbar: "#f6f3ec",
    toolbarForeground: "#1f1e1b",
    toolbarBorder: "#e4dfd4",
    toolbarControl: "#fffdf8",
    toolbarControlForeground: "#1f1e1b",
    toolbarControlHover: "#ede9df",
    surface: "#fffdf8",
    surfaceRaised: "#f0ece3",
    surfaceOverlay: "#fffdf8",
    text: "#1f1e1b",
    textMuted: "#6b665d",
    border: "#e2ddd1",
    input: "#d6d0c3",
    focus: "#b04f27",
    accent: "#b04f27",
    accentForeground: "#fffdf8",
    secondary: "#ede9df",
    secondaryForeground: "#1f1e1b",
    muted: "#efebe3",
    mutedForeground: "#6b665d",
    placeholder: "#857f73",
    secondaryLabel: "#6b665d",
    iconMuted: "#7a746a",
    error: "#c42f45",
    errorForeground: "#a3283a",
    errorSurface: "#f8e4e4",
    warning: "#b97a13",
    warningForeground: "#8a5a0b",
    warningSurface: "#f7edd6",
    update: "#b04f27",
    updateForeground: "#8f3f1d",
    updateSurface: "#f3e3d8",
    accentSurface: "#eee5da",
    accentSurfaceForeground: "#1f1e1b",
    messageSurface: "#ede8de",
    messageForeground: "#1f1e1b",
    messageAction: "#b04f27",
    messageActionForeground: "#fffdf8",
    messageActionHover: "#9a4421",
    codeBackground: "#efebe3",
    codeForeground: "#1f1e1b",
    searchMatchBackground: "#f5dc8a",
    searchMatchForeground: "#1f1e1b",
    searchMatchActiveBackground: "#e3a33a",
    searchMatchActiveForeground: "#1f1e1b",
    sidebar: "#efebe3",
    sidebarForeground: "#1f1e1b",
    sidebarMutedForeground: "#625d54",
    sidebarControlSurface: "#e5e0d5",
    sidebarRowHover: "#e8e3d9",
    sidebarRowActive: "#e5dfd4",
    sidebarRowSelected: "#e2dcd0",
    sidebarBorder: "#e0dace",
    terminalBackground: "#faf8f2",
    terminalForeground: "#1f1e1b",
    terminalCursor: "#b04f27",
    terminalSelection: "#e8dccf",
    terminalScrollbar: "#cfc9bd",
    terminalScrollbarHover: "#b5aea1",
  },
  variants: {
    dark: {
      canvas: "#181715",
      chrome: "#181715",
      toolbar: "#181715",
      toolbarForeground: "#ece8df",
      toolbarBorder: "#2f2d29",
      toolbarControl: "#22211e",
      toolbarControlForeground: "#ece8df",
      toolbarControlHover: "#2a2926",
      surface: "#22211e",
      surfaceRaised: "#2a2926",
      surfaceOverlay: "#2a2926",
      text: "#ece8df",
      textMuted: "#a29c90",
      border: "#34322e",
      input: "#403d38",
      focus: "#d9774a",
      accent: "#d9774a",
      accentForeground: "#181715",
      secondary: "#2a2926",
      secondaryForeground: "#ece8df",
      muted: "#24231f",
      mutedForeground: "#a29c90",
      placeholder: "#847e73",
      secondaryLabel: "#a29c90",
      iconMuted: "#8f897e",
      error: "#e8505f",
      errorForeground: "#f48a92",
      errorSurface: "#3a1e22",
      warning: "#e3a33a",
      warningForeground: "#f0c06a",
      warningSurface: "#352a17",
      update: "#d9774a",
      updateForeground: "#efa27e",
      updateSurface: "#3a271d",
      accentSurface: "#332a24",
      accentSurfaceForeground: "#ece8df",
      messageSurface: "#2c2a26",
      messageForeground: "#ece8df",
      messageAction: "#d9774a",
      messageActionForeground: "#181715",
      messageActionHover: "#e38a60",
      codeBackground: "#1f1e1b",
      codeForeground: "#ece8df",
      searchMatchBackground: "#6b5420",
      searchMatchForeground: "#f6f3ec",
      searchMatchActiveBackground: "#e3a33a",
      searchMatchActiveForeground: "#181715",
      sidebar: "#141311",
      sidebarForeground: "#ece8df",
      sidebarMutedForeground: "#9c968a",
      sidebarControlSurface: "#22211e",
      sidebarRowHover: "#201f1c",
      sidebarRowActive: "#282723",
      sidebarRowSelected: "#2e2c28",
      sidebarBorder: "#2a2825",
      terminalBackground: "#161513",
      terminalForeground: "#ece8df",
      terminalCursor: "#d9774a",
      terminalSelection: "#3d332c",
      terminalScrollbar: "#4a4741",
      terminalScrollbarHover: "#5e5a53",
    },
  },
  syntax: { light: LIGHT_SYNTAX, dark: DARK_SYNTAX },
  sidebarArtwork: false,
  css: MICROCODE_CSS,
};
