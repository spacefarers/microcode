import type { BoardPiece, BoardPiecesUpdate, ThreadId } from "@t3tools/contracts";

export const boardPieceId = (piece: { readonly threadId: ThreadId; readonly name: string }) =>
  `${piece.threadId}\n${piece.name}`;
export const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What a client that has `sent` lacks: new or rewritten pieces whole, others only what is new. */
export function piecesUpdate(
  sent: ReadonlyMap<string, BoardPiece>,
  current: ReadonlyMap<string, BoardPiece>,
): Omit<BoardPiecesUpdate, "whole"> {
  const added: BoardPiece[] = [];
  const changed: BoardPiecesUpdate["changed"][number][] = [];
  for (const [id, piece] of current) {
    const known = sent.get(id);
    if (known === piece) continue;
    if (
      known === undefined ||
      known.createdAt !== piece.createdAt ||
      known.code !== piece.code ||
      !sameJson(known.commands, piece.commands)
    ) {
      added.push(piece);
      continue;
    }
    const results = Object.entries(piece.results).filter(
      ([name, result]) => !sameJson(result, known.results[name]),
    );
    const news = {
      ...(results.length === 0 ? {} : { results: Object.fromEntries(results) }),
      ...(sameJson(piece.state, known.state) ? {} : { state: { value: piece.state } }),
      ...(piece.paused === known.paused ? {} : { paused: piece.paused }),
    };
    if (Object.keys(news).length > 0)
      changed.push({ threadId: piece.threadId, name: piece.name, ...news });
  }
  const removed = [...sent.values()]
    .filter((piece) => !current.has(boardPieceId(piece)))
    .map(({ threadId, name }) => ({ threadId, name }));
  return { added, changed, removed };
}

/** The pieces after an update: only the ones it names are new objects. */
export function applyBoardPieces(
  pieces: ReadonlyMap<string, BoardPiece>,
  update: BoardPiecesUpdate,
): ReadonlyMap<string, BoardPiece> {
  const next = new Map(update.whole ? [] : pieces);
  for (const gone of update.removed) next.delete(boardPieceId(gone));
  for (const piece of update.added) next.set(boardPieceId(piece), piece);
  for (const { threadId, name, results, state, paused } of update.changed) {
    const id = boardPieceId({ threadId, name });
    const known = next.get(id);
    if (known === undefined) continue;
    next.set(id, {
      ...known,
      ...(results === undefined ? {} : { results: { ...known.results, ...results } }),
      ...(state === undefined ? {} : { state: state.value }),
      ...(paused === undefined ? {} : { paused }),
    });
  }
  return next;
}
