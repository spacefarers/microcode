import { describe, expect, it } from "vite-plus/test";

import { cardColumns, columnsWide, fitView, type Frame, placeCards, type Size } from "./frames";

const covers = (a: Frame, b: Frame) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const covered = (frames: ReadonlyMap<string, Frame>) => {
  const all = [...frames];
  return all.flatMap(([key, frame], index) =>
    all
      .slice(index + 1)
      .flatMap(([other, next]) => (covers(frame, next) ? [`${key}~${other}`] : [])),
  );
};
const sizes = (of: Record<string, Size>) => (key: string) => of[key]!;

describe("placeCards", () => {
  const saved = {
    top: { x: 200, y: 100 },
    long: { x: 200, y: 900 },
    next: { x: 1008, y: 900 },
    last: { x: 1816, y: 900 },
  };
  const size = {
    top: { w: 784, h: 500 },
    long: { w: 784, h: 4900 },
    next: { w: 784, h: 1300 },
    last: { w: 784, h: 800 },
  };
  const groups = [Object.keys(saved)];
  const at = (frames: ReadonlyMap<string, Frame>, key: string) => {
    const { x, y } = frames.get(key)!;
    return { x, y };
  };

  it("keeps saved positions, and gives them back once a grown card shrinks", () => {
    const place = (h: number) =>
      placeCards({ groups, saved, sizeOf: sizes({ ...size, top: { w: 784, h } }) });
    expect(Object.fromEntries([...place(500)].map(([key]) => [key, at(place(500), key)]))).toEqual(
      saved,
    );
    const grown = place(1000);
    expect(covered(grown)).toEqual([]);
    expect(at(grown, "top")).toEqual(saved.top);
    // Only the card it grew into gives way.
    expect(at(grown, "long")).toEqual({ x: 200, y: 1124 });
    expect(at(grown, "next")).toEqual(saved.next);
  });

  it("leaves a dropped card where it was dropped and moves only what it covers", () => {
    const frames = placeCards({
      groups,
      saved: { ...saved, top: { x: 900, y: 1000 } },
      sizeOf: sizes(size),
      dropped: "top",
    });
    expect(covered(frames)).toEqual([]);
    expect(at(frames, "top")).toEqual({ x: 900, y: 1000 });
    expect(at(frames, "last")).toEqual(saved.last);
  });

  it("packs cards with no position around the ones that have one", () => {
    const keys = Array.from({ length: 14 }, (_, index) => `c${index}`);
    const of = Object.fromEntries(
      keys.map((key, index) => [
        key,
        { w: columnsWide(1 + (index % 3)), h: 120 + ((index * 397) % 900) },
      ]),
    );
    const frames = placeCards({
      groups: [keys.slice(0, 5), keys.slice(5)],
      saved: { c3: { x: 300, y: 250 } },
      sizeOf: sizes(of),
      moved: ["c3"],
    });
    expect(covered(frames)).toEqual([]);
    expect(at(frames, "c3")).toEqual({ x: 300, y: 250 });
  });
});

describe("cardColumns", () => {
  it("widens a tall strip once and does not flip back", () => {
    const area = 380 * 900;
    let columns = 1;
    for (let pass = 0; pass < 4; pass++) {
      const w = columnsWide(columns);
      columns = cardColumns(columns, { w, h: area / w });
    }
    expect(columns).toBe(2);
    expect(cardColumns(2, { w: columnsWide(2), h: 60 })).toBe(1);
  });

  it("makes room for a page with a width of its own", () => {
    expect(cardColumns(1, { w: columnsWide(1), h: 200 }, 928)).toBe(3);
  });
});

describe("fitView", () => {
  it("shows the top of a card that would be too small to read whole", () => {
    const view = fitView([{ x: 100, y: 50, w: 784, h: 9000 }], { width: 1000, height: 800 }, 0.5)!;
    expect(view.zoom).toBe(0.5);
    expect(50 * view.zoom + view.y).toBeGreaterThan(0);
    expect(50 * view.zoom + view.y).toBeLessThan(60);
  });
});
