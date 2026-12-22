import type { BoardWidget, BoardWidgetsUpdate, ThreadId } from "@t3tools/contracts";

export const boardWidgetId = (widget: { readonly threadId: ThreadId; readonly key: string }) =>
  `${widget.threadId}\n${widget.key}`;
export const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What a client that has `sent` lacks: new widgets whole, known ones by field. */
export function widgetsUpdate(
  sent: ReadonlyMap<string, BoardWidget>,
  current: ReadonlyMap<string, BoardWidget>,
): Omit<BoardWidgetsUpdate, "whole"> {
  const added: BoardWidget[] = [];
  const changed: { threadId: ThreadId; key: string; fields: Record<string, unknown> }[] = [];
  for (const [id, widget] of current) {
    const known = sent.get(id);
    if (known === widget) continue;
    if (known === undefined || known.createdAt !== widget.createdAt) {
      added.push(widget);
      continue;
    }
    const fields = Object.fromEntries(
      Object.entries(widget).filter(
        ([name, value]) => !sameJson(value, known[name as keyof BoardWidget]),
      ),
    );
    if (Object.keys(fields).length > 0)
      changed.push({ threadId: widget.threadId, key: widget.key, fields });
  }
  const removed = [...sent.values()]
    .filter((widget) => !current.has(boardWidgetId(widget)))
    .map(({ threadId, key }) => ({ threadId, key }));
  return { added, changed, removed };
}

/** The widgets after an update: only the ones it names are new objects. */
export function applyBoardWidgets(
  widgets: ReadonlyMap<string, BoardWidget>,
  update: BoardWidgetsUpdate,
): ReadonlyMap<string, BoardWidget> {
  const next = new Map(update.whole ? [] : widgets);
  for (const gone of update.removed) next.delete(boardWidgetId(gone));
  for (const widget of update.added) next.set(boardWidgetId(widget), widget);
  for (const { fields, ...target } of update.changed) {
    const known = next.get(boardWidgetId(target));
    if (known) next.set(boardWidgetId(target), { ...known, ...fields });
  }
  return next;
}
