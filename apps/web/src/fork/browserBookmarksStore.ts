import { create } from "zustand";

import { randomUUID } from "~/lib/utils";

const BOOKMARKS_STORAGE_KEY = "microcode:browser-bookmarks:v1";
const GLOBAL_HISTORY_STORAGE_KEY = "microcode:browser-global-history:v1";
const MAX_GLOBAL_HISTORY_ENTRIES = 2_000;
const MAX_BOOKMARKS = 1_000;

export interface BrowserBookmark {
  readonly id: string;
  readonly url: string;
  readonly title: string;
  readonly createdAt: number;
}

export interface GlobalHistoryEntry {
  readonly url: string;
  readonly title: string;
  readonly lastVisitedAt: number;
  readonly visitCount: number;
}

export interface OmniboxSuggestion {
  readonly kind: "bookmark" | "history";
  readonly url: string;
  readonly title: string;
}

const normalizeUrlKey = (rawUrl: string): string | null => {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    parsed.username = "";
    parsed.password = "";
    return parsed.href;
  } catch {
    return null;
  }
};

const readJsonStorage = <T>(key: string, fallback: T): T => {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

const writeJsonStorage = (key: string, value: unknown): void => {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota or private-storage failures must not break browsing.
  }
};

interface BrowserBookmarksAndHistoryState {
  readonly bookmarks: ReadonlyArray<BrowserBookmark>;
  readonly globalHistory: ReadonlyArray<GlobalHistoryEntry>;
  readonly toggleBookmark: (url: string, title?: string) => boolean;
  readonly removeBookmark: (id: string) => void;
  readonly recordGlobalVisit: (url: string, title?: string) => void;
  readonly removeGlobalVisit: (url: string) => void;
  readonly clearGlobalHistory: () => void;
}

export const useBrowserLibraryStore = create<BrowserBookmarksAndHistoryState>((set, get) => ({
  bookmarks: readJsonStorage<Array<BrowserBookmark>>(BOOKMARKS_STORAGE_KEY, []),
  globalHistory: readJsonStorage<Array<GlobalHistoryEntry>>(GLOBAL_HISTORY_STORAGE_KEY, []),

  toggleBookmark: (rawUrl, rawTitle) => {
    const url = normalizeUrlKey(rawUrl);
    if (!url) return false;
    const current = get().bookmarks;
    const existing = current.find((b) => b.url === url);
    if (existing) {
      const next = current.filter((b) => b.id !== existing.id);
      writeJsonStorage(BOOKMARKS_STORAGE_KEY, next);
      set({ bookmarks: next });
      return false;
    }
    const title = rawTitle?.trim() || new URL(url).host;
    const entry: BrowserBookmark = {
      id: randomUUID(),
      url,
      title: title.slice(0, 200),
      createdAt: Date.now(),
    };
    const next = [entry, ...current].slice(0, MAX_BOOKMARKS);
    writeJsonStorage(BOOKMARKS_STORAGE_KEY, next);
    set({ bookmarks: next });
    return true;
  },

  removeBookmark: (id) => {
    const next = get().bookmarks.filter((b) => b.id !== id);
    writeJsonStorage(BOOKMARKS_STORAGE_KEY, next);
    set({ bookmarks: next });
  },

  recordGlobalVisit: (rawUrl, rawTitle) => {
    const url = normalizeUrlKey(rawUrl);
    if (!url) return;
    const current = get().globalHistory;
    const existing = current.find((h) => h.url === url);
    const title = rawTitle?.trim() || existing?.title || new URL(url).host;
    const entry: GlobalHistoryEntry = {
      url,
      title: title.slice(0, 200),
      lastVisitedAt: Date.now(),
      visitCount: (existing?.visitCount ?? 0) + 1,
    };
    const next = [entry, ...current.filter((h) => h.url !== url)].slice(
      0,
      MAX_GLOBAL_HISTORY_ENTRIES,
    );
    writeJsonStorage(GLOBAL_HISTORY_STORAGE_KEY, next);
    set({ globalHistory: next });
  },

  removeGlobalVisit: (url) => {
    const next = get().globalHistory.filter((h) => h.url !== url);
    writeJsonStorage(GLOBAL_HISTORY_STORAGE_KEY, next);
    set({ globalHistory: next });
  },

  clearGlobalHistory: () => {
    writeJsonStorage(GLOBAL_HISTORY_STORAGE_KEY, []);
    set({ globalHistory: [] });
  },
}));

export function isUrlBookmarked(
  bookmarks: ReadonlyArray<BrowserBookmark>,
  rawUrl: string,
): boolean {
  const url = normalizeUrlKey(rawUrl);
  return url !== null && bookmarks.some((b) => b.url === url);
}

/**
 * Ranks matching bookmarks and global history entries for the Chrome-style Omnibox dropdown.
 */
export function rankOmniboxSuggestions(input: {
  readonly query: string;
  readonly bookmarks: ReadonlyArray<BrowserBookmark>;
  readonly globalHistory: ReadonlyArray<GlobalHistoryEntry>;
  readonly limit?: number;
}): ReadonlyArray<OmniboxSuggestion> {
  const limit = input.limit ?? 8;
  const q = input.query.trim().toLowerCase();
  const seen = new Set<string>();
  const scored: Array<{ readonly score: number; readonly item: OmniboxSuggestion }> = [];

  const scoreMatch = (url: string, title: string, baseBoost: number): number | null => {
    if (q.length === 0) return baseBoost;
    const lowerUrl = url.toLowerCase();
    const lowerTitle = title.toLowerCase();
    let host = "";
    try {
      host = new URL(url).host.toLowerCase();
    } catch {
      host = "";
    }
    if (host.startsWith(q)) return baseBoost + 100;
    if (lowerUrl.startsWith(q)) return baseBoost + 90;
    if (lowerTitle.startsWith(q)) return baseBoost + 80;
    if (host.includes(q)) return baseBoost + 60;
    if (lowerTitle.includes(q)) return baseBoost + 45;
    if (lowerUrl.includes(q)) return baseBoost + 30;
    return null;
  };

  for (const bookmark of input.bookmarks) {
    if (seen.has(bookmark.url)) continue;
    const score = scoreMatch(bookmark.url, bookmark.title, 20);
    if (score === null) continue;
    seen.add(bookmark.url);
    scored.push({
      score,
      item: { kind: "bookmark", url: bookmark.url, title: bookmark.title },
    });
  }

  for (const entry of input.globalHistory) {
    if (seen.has(entry.url)) continue;
    const frequencyBoost = Math.min(15, Math.log2(entry.visitCount + 1) * 4);
    const score = scoreMatch(entry.url, entry.title, frequencyBoost);
    if (score === null) continue;
    seen.add(entry.url);
    scored.push({
      score,
      item: { kind: "history", url: entry.url, title: entry.title },
    });
  }

  return scored
    .toSorted((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.item);
}
