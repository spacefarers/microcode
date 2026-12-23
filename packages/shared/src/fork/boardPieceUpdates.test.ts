import { type BoardPiece, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { applyBoardPieces, piecesUpdate } from "./boardPieceUpdates.ts";

const AT = "2026-01-01T00:00:00.000Z";
const result = (data: unknown) => ({ data, checkedAt: AT, error: null, everySeconds: 60 });
const piece = (name: string, over: Partial<BoardPiece> = {}): BoardPiece => ({
  threadId: ThreadId.make("bot"),
  name,
  code: "export default () => null;",
  compiled: "exports.default = () => null;",
  library: 1,
  uses: [],
  at: null,
  width: null,
  backdrop: false,
  sites: [],
  tools: ["t3_thread_list"],
  feeds: [],
  results: { a: result(1), b: result(1) },
  state: { open: true },
  saves: 1,
  paused: false,
  createdAt: AT,
  writtenAt: AT,
  ...over,
});
const SAVED_AGAIN = { state: { open: false }, saves: 2 };
const mapOf = (...pieces: BoardPiece[]) =>
  new Map(pieces.map((entry) => [`${entry.threadId}\n${entry.name}`, entry]));

it("sends a client only what it lacks, and it ends up with the same pieces", () => {
  const before = mapOf(piece("same"), piece("ran"), piece("edited"), piece("gone"));
  const edited = piece("edited", {
    code: "<b></b>",
    tools: [],
    results: {},
    writtenAt: "2026-01-01T00:01:00.000Z",
  });
  const after = mapOf(
    piece("same", SAVED_AGAIN),
    piece("ran", { results: { a: result(1), b: result(2) }, ...SAVED_AGAIN }),
    { ...edited, ...SAVED_AGAIN },
    piece("new", SAVED_AGAIN),
  );
  const update = piecesUpdate(before, after);
  expect(update.added.map(({ name }) => name)).toEqual(["edited", "new"]);
  expect(update.changed).toEqual([{ threadId: "bot", name: "ran", results: { b: result(2) } }]);
  // One section keeps one set of values, so it is sent once and not with every piece.
  expect(update.saved).toEqual([{ threadId: "bot", ...SAVED_AGAIN }]);
  expect(update.added.every(({ state }) => state === null)).toBe(true);
  expect(applyBoardPieces(before, { whole: false, ...update })).toEqual(after);
  // After a reconnect, what the first update leaves out is gone.
  expect(applyBoardPieces(before, { whole: true, ...piecesUpdate(new Map(), after) })).toEqual(
    after,
  );
});
