import { type BoardWidget, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { applyBoardWidgets, widgetsUpdate } from "./boardWidgetUpdates.ts";

const widget = (key: string, over: Partial<BoardWidget> = {}): BoardWidget => ({
  threadId: ThreadId.make("bot"),
  key,
  view: `<w-number value="{{${key}}}">`,
  script: "true",
  everySeconds: 60,
  paused: false,
  data: { [key]: 1 },
  checkedAt: "2026-01-01T00:00:00.000Z",
  error: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  ...over,
});
const mapOf = (...widgets: BoardWidget[]) =>
  new Map(widgets.map((entry) => [`${entry.threadId}\n${entry.key}`, entry]));

it("sends a client only what it lacks, and it ends up with the same widgets", () => {
  const before = mapOf(widget("a"), widget("b"), widget("gone"));
  const after = mapOf(
    widget("a"),
    widget("b", { data: { b: 2 }, checkedAt: "2026-01-01T00:01:00.000Z" }),
    widget("new"),
  );
  const update = widgetsUpdate(before, after);
  expect(update.added.map(({ key }) => key)).toEqual(["new"]);
  expect(update.changed).toEqual([
    {
      threadId: "bot",
      key: "b",
      fields: { data: { b: 2 }, checkedAt: "2026-01-01T00:01:00.000Z" },
    },
  ]);
  expect(applyBoardWidgets(before, { whole: false, ...update })).toEqual(after);
  // After a reconnect, what the first update leaves out is gone.
  expect(applyBoardWidgets(before, { whole: true, ...widgetsUpdate(new Map(), after) })).toEqual(
    after,
  );
});
