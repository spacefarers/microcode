// Apart from the library itself, which is built with the help of the compiler that reads this.
/** What a piece may import, by module. */
export const PIECE_MODULES = {
  react: null,
  board: [
    "Chart",
    "Markdown",
    "Progress",
    "Stat",
    "StatusList",
    "Table",
    "callTool",
    "openThread",
    "useBot",
    "useFeed",
    "useLive",
    "useSaved",
  ],
} as const satisfies Record<string, readonly string[] | null>;
