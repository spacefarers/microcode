import type { Subject, TrackedRow } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { current, exchanges, listedThings, scopeOf } from "./teammate.ts";

const at = (minute: number) => `2026-12-24T10:${String(minute).padStart(2, "0")}:00.000Z`;

describe("exchanges", () => {
  const said = [
    { id: "ask-1", at: at(0) },
    { id: "ask-2", at: at(5), typedIn: "rollout" },
    { id: "quick", under: "ask-2", at: at(6), about: "index" },
    { id: "late", under: "ask-1", at: at(50), about: "rollout" },
    { id: "other", under: "ask-1", at: at(51), about: "index" },
  ];

  it("puts a late answer under its ask, however much was said meanwhile", () => {
    expect(
      exchanges(said).map(({ head, answers }) => [head.id, answers.map(({ id }) => id)]),
    ).toEqual([
      ["ask-1", ["late", "other"]],
      ["ask-2", ["quick"]],
    ]);
  });

  it("shows on a page what is about it, and what was asked there whatever it is about", () => {
    const page = exchanges(said, new Set(["rollout"]));
    expect(page.map(({ head, answers }) => [head.id, answers.map(({ id }) => id)])).toEqual([
      ["ask-1", ["late"]],
      ["ask-2", ["quick"]],
    ]);
  });
});

it("lists everything that runs or needs the person, and only the latest three others", () => {
  const row = (id: string, minute: number, more: Partial<TrackedRow> = {}): TrackedRow => ({
    id,
    title: id,
    unread: false,
    fresh: true,
    at: at(minute),
    threads: [],
    ...more,
  });
  const tracked = [
    row("old", 1),
    row("runs-1", 2, { activity: "working" }),
    row("done-1", 3),
    row("asks", 4, { activity: "needs-you" }),
    row("done-2", 5),
    row("runs-2", 6, { activity: "waiting" }),
    row("done-3", 7),
    row("quiet", 8, { fresh: false }),
  ];
  expect(listedThings({ tracked }).map(({ id }) => id)).toEqual([
    "runs-1",
    "done-1",
    "asks",
    "done-2",
    "runs-2",
    "done-3",
  ]);
});

it("follows merges, also of the project a thing is in", () => {
  const subject = (id: string, more: Partial<Subject> = {}): [string, Subject] => [
    id,
    {
      id,
      title: id,
      notes: [],
      changes: [],
      threads: [],
      createdAt: at(0),
      updatedAt: at(0),
      ...more,
    },
  ];
  const subjects = new Map([
    subject("shop"),
    subject("store", { mergedInto: "shop" }),
    subject("cart", { projectId: "store" }),
    subject("basket", { projectId: "shop", mergedInto: "cart" }),
  ]);
  expect(current(subjects, "basket")?.id).toBe("cart");
  expect([...scopeOf(subjects, "shop")].toSorted()).toEqual(["basket", "cart", "shop", "store"]);
});
