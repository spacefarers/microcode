import type { BoardPiece, ThreadId } from "@t3tools/contracts";

import { DEFAULT_SECTION } from "./defaultSection.ts";
import { PIECE_MODULES } from "./pieceModules.ts";
import { DEFAULT_SECTION_COMPILED, PIECE_RUNTIME } from "./pieceRuntime.generated.ts";

/**
 * The library a piece is written for, kept with it. Additions stay in the same version. A change that
 * would break pieces written before it gets a new number, and the text of the old one stays below
 * for as long as such pieces may exist: the piece keeps the library it was written and looked at with.
 */
export const PIECE_LIBRARY = 1;
const RUNTIMES: Readonly<Record<number, string>> = { [PIECE_LIBRARY]: PIECE_RUNTIME };

/** Undefined for a piece from a server newer than this app. */
export const pieceRuntime = (library: number): string | undefined => RUNTIMES[library];

const HAS: ReadonlySet<string> = new Set(PIECE_MODULES.board);
/** Whether this app has all of the library the piece needs. One from a newer server may need more. */
export const canRun = ({ library, uses }: Pick<BoardPiece, "library" | "uses">) =>
  pieceRuntime(library) !== undefined && uses.every((name) => HAS.has(name));

const NEVER = "1970-01-01T00:00:00.000Z";
const defaults = new Map<ThreadId, BoardPiece>();
/** The piece of a bot that has written none, the same one each time, as its page is made from it. */
export function defaultPiece(threadId: ThreadId): BoardPiece {
  const piece = defaults.get(threadId) ?? newDefaultPiece(threadId);
  defaults.set(threadId, piece);
  return piece;
}
const newDefaultPiece = (threadId: ThreadId): BoardPiece => ({
  threadId,
  name: "default",
  code: DEFAULT_SECTION,
  compiled: DEFAULT_SECTION_COMPILED,
  library: PIECE_LIBRARY,
  uses: [],
  sites: [],
  tools: [],
  feeds: [],
  at: null,
  width: null,
  backdrop: false,
  results: {},
  state: null,
  saves: 0,
  paused: false,
  createdAt: NEVER,
  writtenAt: NEVER,
});
