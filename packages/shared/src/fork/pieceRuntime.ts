import { PIECE_RUNTIME } from "./pieceRuntime.generated.ts";

/**
 * The library a piece is written for, kept with it. Additions stay in the same version. A change that
 * would break pieces written before it gets a new number, and the text of the old one stays below
 * for as long as such pieces may exist: the piece keeps the library it was written and looked at with.
 */
export const PIECE_LIBRARY = 1;
const RUNTIMES: Readonly<Record<number, string>> = { [PIECE_LIBRARY]: PIECE_RUNTIME };

/** Undefined for a piece from a server newer than this app. */
export const pieceRuntime = (library: number): string | undefined => RUNTIMES[library];

/** What a piece may import, by module. */
export const PIECE_MODULES = {
  react: null,
  board: [
    "Chart",
    "Progress",
    "Stat",
    "StatusList",
    "Table",
    "callTool",
    "useFeed",
    "useLive",
    "useSaved",
  ],
} as const satisfies Record<string, readonly string[] | null>;
