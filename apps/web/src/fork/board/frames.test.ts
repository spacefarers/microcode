import { describe, expect, it } from "vite-plus/test";

import { type Frame, layoutSection, type Size } from "@t3tools/shared/fork/sectionLayout";

import { fitView, placeCards, placeNewCards } from "./frames";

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
        { w: 380 * (1 + (index % 3)), h: 120 + ((index * 397) % 900) },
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

describe("layoutSection", () => {
  const piece = (name: string, x?: number, y?: number, backdrop = false) => ({
    name,
    at: x === undefined ? null : { x, y: y ?? 0 },
    backdrop,
  });

  it("puts pieces where the bot did, and the rest below", () => {
    const pieces = [piece("a", 40, 40), piece("b", 300, 40), piece("c")];
    const back = piece("back", undefined, undefined, true);
    const sizeOf = sizes({
      a: { w: 200, h: 100 },
      b: { w: 200, h: 50 },
      c: { w: 100, h: 20 },
      back: { w: 1, h: 1 },
    });
    const { frames, size } = layoutSection([back, ...pieces], sizeOf);
    expect(frames.get("b")).toEqual({ x: 300, y: 40, w: 200, h: 50 });
    expect(frames.get("c")).toEqual({ x: 40, y: 152, w: 100, h: 20 });
    // The margin the bot left on one side of the backdrop is there on the other.
    expect(size).toEqual({ w: 540, h: 212 });
    // With nothing behind them there is no margin, so a removed piece leaves no hole.
    const bare = layoutSection(pieces, sizeOf);
    expect(bare.frames.get("a")).toEqual({ x: 0, y: 0, w: 200, h: 100 });
    expect(bare.size).toEqual({ w: 460, h: 132 });
  });

  it("lets no piece cover another as it grows, and lays a backdrop under all of them", () => {
    const { frames, size } = layoutSection(
      [piece("back", undefined, undefined, true), piece("a", 0, 0), piece("b", 0, 60)],
      sizes({ back: { w: 1, h: 1 }, a: { w: 200, h: 100 }, b: { w: 200, h: 50 } }),
    );
    expect(frames.get("b")).toEqual({ x: 0, y: 112, w: 200, h: 50 });
    expect(frames.get("back")).toEqual({ x: 0, y: 0, ...size });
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

describe("placeNewCards", () => {
  const seen = { x: 0, y: 0, w: 1200, h: 900 };
  const size = { w: 380, h: 440 };

  it("puts a card right below its comment, and the next of the same comment beside it", () => {
    const comment = { id: "c", frame: { x: 500, y: 100, w: 320, h: 300 } };
    const cards = ["a", "b"].map((key) => ({ key, size, comment }));
    const places = placeNewCards({ cards, rows: new Map(), placed: [comment.frame], seen });
    expect(places.get("a")).toEqual({ x: 500, y: 424 });
    expect(places.get("b")).toEqual({ x: 904, y: 424 });
    // One that comes later joins the row, however tall the others have become.
    const rows = new Map([["c", [{ x: 500, y: 600, w: 380, h: 2000 }]]]);
    const later = placeNewCards({ cards: [cards[1]!], rows, placed: [...rows.get("c")!], seen });
    expect(later.get("b")).toEqual({ x: 904, y: 600 });
  });

  it("goes to the nearest free spot below when something is there, however far off screen", () => {
    const comment = { id: "c", frame: { x: 0, y: 700, w: 320, h: 180 } };
    const there = { x: 0, y: 950, w: 2000, h: 300 };
    const places = placeNewCards({
      cards: [{ key: "a", size, comment }],
      rows: new Map(),
      placed: [there],
      seen,
    });
    expect(places.get("a")).toEqual({ x: 0, y: 1274 });
  });

  it("goes where the person is looking when no comment led to it", () => {
    const placed = [{ x: 0, y: 0, w: 700, h: 880 }];
    const places = placeNewCards({
      cards: [{ key: "a", size, comment: null }],
      rows: new Map(),
      placed,
      seen,
    });
    expect(places.get("a")).toEqual({ x: 724, y: 24 });
  });
});

describe("late cards", () => {
  const sizeOf = (sizes: Record<string, Size>) => (key: string) => sizes[key]!;

  it("give way to those already there, the later to the earlier", () => {
    const frames = placeCards({
      groups: [["new", "newer", "old"]],
      saved: { new: { x: 0, y: 0 }, newer: { x: 0, y: 500 }, old: { x: 0, y: 1000 } },
      sizeOf: sizeOf({
        new: { w: 380, h: 900 },
        newer: { w: 380, h: 440 },
        old: { w: 380, h: 440 },
      }),
      late: ["new", "newer"],
    });
    expect(frames.get("old")).toMatchObject({ x: 0, y: 1000 });
    expect(frames.get("new")).toMatchObject({ x: 0, y: 0 });
    expect(covered(frames)).toEqual([]);
  });

  it("stay where they are when one of their row is taken out of it", () => {
    const frames = placeCards({
      groups: [["a", "b"]],
      saved: { a: { x: 500, y: 424 }, b: { x: 3000, y: 424 } },
      sizeOf: () => ({ w: 380, h: 440 }),
      late: ["a"],
      below: { a: "comment" },
      dropped: "b",
    });
    expect(frames.get("a")).toMatchObject({ x: 500, y: 424 });
  });

  it("of one comment stay in a row when the first gets wide", () => {
    const frames = placeCards({
      groups: [["a", "b"]],
      saved: { a: { x: 500, y: 424 }, b: { x: 904, y: 424 } },
      sizeOf: sizeOf({ a: { w: 784, h: 260 }, b: { w: 380, h: 440 } }),
      late: ["a", "b"],
      below: { a: "comment", b: "comment" },
    });
    expect(frames.get("b")).toMatchObject({ x: 1308, y: 424 });
  });
});
