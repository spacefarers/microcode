import { describe, expect, it } from "vite-plus/test";

import {
  isUrlBookmarked,
  rankOmniboxSuggestions,
  type BrowserBookmark,
  type GlobalHistoryEntry,
} from "./browserBookmarksStore";

describe("browserBookmarksStore helpers", () => {
  const bookmarks: ReadonlyArray<BrowserBookmark> = [
    {
      id: "1",
      url: "https://company.okta.com/app/UserHome",
      title: "Okta Dashboard",
      createdAt: 100,
    },
    {
      id: "2",
      url: "https://github.com/spacefarers/microcode",
      title: "Microcode Repo",
      createdAt: 200,
    },
  ];

  const history: ReadonlyArray<GlobalHistoryEntry> = [
    {
      url: "https://company.okta.com/app/UserHome",
      title: "Okta Dashboard",
      lastVisitedAt: 300,
      visitCount: 5,
    },
    {
      url: "https://docs.okta.com/fastpass",
      title: "Okta FastPass Docs",
      lastVisitedAt: 250,
      visitCount: 3,
    },
    {
      url: "https://linear.app/team",
      title: "Linear Issues",
      lastVisitedAt: 400,
      visitCount: 1,
    },
  ];

  it("matches bookmarked URLs while stripping credentials", () => {
    expect(isUrlBookmarked(bookmarks, "https://company.okta.com/app/UserHome")).toBe(true);
    expect(isUrlBookmarked(bookmarks, "https://user:pass@company.okta.com/app/UserHome")).toBe(
      true,
    );
    expect(isUrlBookmarked(bookmarks, "https://example.com")).toBe(false);
  });

  it("ranks bookmarks ahead of duplicate history entries and matches host/title prefixes", () => {
    const results = rankOmniboxSuggestions({
      query: "okta",
      bookmarks,
      globalHistory: history,
      limit: 5,
    });
    expect(results).toEqual([
      {
        kind: "bookmark",
        url: "https://company.okta.com/app/UserHome",
        title: "Okta Dashboard",
      },
      {
        kind: "history",
        url: "https://docs.okta.com/fastpass",
        title: "Okta FastPass Docs",
      },
    ]);
  });
});
