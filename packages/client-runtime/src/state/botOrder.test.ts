import { botGroup, listBots } from "@t3tools/shared/fork/threadBots";
import { expect, it } from "vite-plus/test";

import { applyPendingBotOrder, planBotMove, pendingBotOrder } from "./botOrder.ts";

type Row = {
  id: string;
  environmentId: string;
  group: ReturnType<typeof botGroup>;
  createdAt: string;
  archivedAt: string | null;
  settledOverride: "settled" | "active" | null;
  pinnedAt: string | null;
  activeOrderKey: string | null;
};

const bot = (name: string, options: Partial<Row> = {}): Row => ({
  id: `main-${name}`,
  environmentId: "env-a",
  group: botGroup(name),
  createdAt: "2026-04-10T10:00:00.000Z",
  archivedAt: null,
  settledOverride: null,
  pinnedAt: null,
  activeOrderKey: null,
  ...options,
});

const names = (rows: readonly Row[] | readonly never[]) =>
  listBots(rows as never[]).map((b) => b.group.name);

/** Applies a move as the server would, then lists again. */
function move(rows: readonly Row[], name: string, destination: Parameters<typeof planBotMove>[2]) {
  const writes = planBotMove(listBots(rows as never[]) as never, botGroup(name)!.id, destination);
  if (writes === null) return null;
  return applyPendingBotOrder(rows as never[], pendingBotOrder(new Map(), writes));
}

it("keeps placed bots where the person put them, then lists new ones by name", () => {
  const rows = [bot("Cleo"), bot("Abe"), bot("Bea")];
  expect(names(rows)).toEqual(["Abe", "Bea", "Cleo"]);
  const moved = move(rows, "Cleo", { targetId: botGroup("Abe")!.id, placement: "before" })!;
  expect(names(moved)).toEqual(["Cleo", "Abe", "Bea"]);
  expect(names(move(moved, "Cleo", "down")!)).toEqual(["Abe", "Cleo", "Bea"]);
  // A bot added later, on another machine, lands after the placed ones.
  expect(names([...moved, bot("Aaron", { environmentId: "env-b" })])).toEqual([
    "Cleo",
    "Abe",
    "Bea",
    "Aaron",
  ]);
});

it("moves a bot only within its run: pinned stays first, archived stays put", () => {
  const rows = [
    bot("Abe", { pinnedAt: "2026-04-10T10:00:00.000Z" }),
    bot("Bea"),
    bot("Cleo", { settledOverride: "settled" }),
  ];
  expect(move(rows, "Bea", { targetId: botGroup("Abe")!.id, placement: "before" })).toBeNull();
  expect(move(rows, "Bea", "up")).toBeNull();
  expect(move(rows, "Cleo", "up")).toBeNull();
});

it("stops showing a pending move once another write replaced it", () => {
  const rows = [bot("Abe"), bot("Bea")];
  const writes = planBotMove(listBots(rows as never[]) as never, botGroup("Bea")!.id, "up")!;
  const pending = pendingBotOrder(new Map(), writes);
  const elsewhere = rows.map((row) => ({
    ...row,
    activeOrderKey: row.id === "main-Abe" ? "a" : "b",
  }));
  expect(names(applyPendingBotOrder(elsewhere as never[], pending))).toEqual(["Abe", "Bea"]);
});
