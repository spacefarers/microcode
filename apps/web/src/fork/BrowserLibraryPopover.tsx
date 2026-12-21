import { Bookmark, Clock, Star, Trash2, X } from "lucide-react";
import { useState } from "react";
import { T, useGT } from "gt-react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { Separator } from "~/components/ui/separator";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";

import { isUrlBookmarked, useBrowserLibraryStore } from "./browserBookmarksStore";

export function BrowserBookmarkButton(props: { readonly url: string; readonly title?: string }) {
  const gt = useGT();
  const bookmarks = useBrowserLibraryStore((state) => state.bookmarks);
  const toggleBookmark = useBrowserLibraryStore((state) => state.toggleBookmark);
  const bookmarked = isUrlBookmarked(bookmarks, props.url);

  if (!props.url || (!props.url.startsWith("http://") && !props.url.startsWith("https://"))) {
    return null;
  }

  return (
    <SharedTooltipTrigger
      render={
        <Button
          variant="ghost"
          size="icon-xs"
          type="button"
          onClick={() => toggleBookmark(props.url, props.title)}
          aria-label={bookmarked ? gt`Remove bookmark` : gt`Bookmark this page`}
          aria-pressed={bookmarked}
        />
      }
      label={bookmarked ? gt`Remove bookmark` : gt`Bookmark this page`}
    >
      <Star
        className={cn(
          "size-3.5",
          bookmarked ? "fill-primary text-primary" : "text-muted-foreground",
        )}
      />
    </SharedTooltipTrigger>
  );
}

export function BrowserLibraryPopover(props: {
  readonly open: boolean;
  readonly initialTab?: "bookmarks" | "history";
  readonly onOpenChange: (open: boolean) => void;
  readonly onNavigate: (url: string) => void;
}) {
  const gt = useGT();
  const [tab, setTab] = useState<"bookmarks" | "history">(props.initialTab ?? "bookmarks");
  const [query, setQuery] = useState("");
  const bookmarks = useBrowserLibraryStore((state) => state.bookmarks);
  const globalHistory = useBrowserLibraryStore((state) => state.globalHistory);
  const removeBookmark = useBrowserLibraryStore((state) => state.removeBookmark);
  const removeGlobalVisit = useBrowserLibraryStore((state) => state.removeGlobalVisit);
  const clearGlobalHistory = useBrowserLibraryStore((state) => state.clearGlobalHistory);

  const q = query.trim().toLowerCase();
  const filteredBookmarks = q
    ? bookmarks.filter((b) => b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q))
    : bookmarks;
  const filteredHistory = q
    ? globalHistory.filter(
        (h) => h.title.toLowerCase().includes(q) || h.url.toLowerCase().includes(q),
      )
    : globalHistory.slice(0, 100);

  return (
    <Popover open={props.open} onOpenChange={props.onOpenChange}>
      <SharedTooltipTrigger
        render={
          <PopoverTrigger
            render={
              <Button
                variant={props.open ? "secondary" : "ghost"}
                size="icon-xs"
                type="button"
                aria-label={gt`Bookmarks & History`}
              />
            }
          />
        }
        label={gt`Bookmarks & History`}
      >
        <Bookmark className="size-3.5" />
      </SharedTooltipTrigger>

      <PopoverPopup align="end" width="md" padding="compact" sideOffset={6}>
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-1">
            <div className="flex items-center gap-1">
              <Button
                variant={tab === "bookmarks" ? "secondary" : "ghost"}
                size="xs"
                type="button"
                onClick={() => setTab("bookmarks")}
              >
                <Star className="size-3" />
                <T>Bookmarks</T>
              </Button>
              <Button
                variant={tab === "history" ? "secondary" : "ghost"}
                size="xs"
                type="button"
                onClick={() => setTab("history")}
              >
                <Clock className="size-3" />
                <T>History</T>
              </Button>
            </div>
            {tab === "history" && globalHistory.length > 0 ? (
              <Button variant="ghost-muted" size="xs" type="button" onClick={clearGlobalHistory}>
                <Trash2 className="size-3" />
                <T>Clear</T>
              </Button>
            ) : null}
          </div>

          <Input
            size="sm"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={tab === "bookmarks" ? gt`Search bookmarks…` : gt`Search history…`}
            aria-label={tab === "bookmarks" ? gt`Search bookmarks` : gt`Search history`}
          />

          <Separator />

          <div className="flex max-h-72 flex-col gap-0.5 overflow-y-auto">
            {tab === "bookmarks" ? (
              filteredBookmarks.length === 0 ? (
                <div className="py-6 text-center text-xs text-muted-foreground">
                  <T>No bookmarks yet. Click the star in the address bar to save a page.</T>
                </div>
              ) : (
                filteredBookmarks.map((bookmark) => (
                  <div
                    key={bookmark.id}
                    className="group flex items-center gap-1.5 rounded-md px-2 py-1.5 hover:bg-accent"
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => {
                        props.onNavigate(bookmark.url);
                        props.onOpenChange(false);
                      }}
                    >
                      <div className="truncate text-xs font-medium text-foreground">
                        {bookmark.title}
                      </div>
                      <div className="truncate text-2xs text-muted-foreground">{bookmark.url}</div>
                    </button>
                    <span className="opacity-0 group-hover:opacity-100">
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        type="button"
                        aria-label={gt`Remove bookmark`}
                        onClick={() => removeBookmark(bookmark.id)}
                      >
                        <X className="size-3" />
                      </Button>
                    </span>
                  </div>
                ))
              )
            ) : filteredHistory.length === 0 ? (
              <div className="py-6 text-center text-xs text-muted-foreground">
                <T>No browsing history.</T>
              </div>
            ) : (
              filteredHistory.map((entry) => (
                <div
                  key={entry.url}
                  className="group flex items-center gap-1.5 rounded-md px-2 py-1.5 hover:bg-accent"
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    onClick={() => {
                      props.onNavigate(entry.url);
                      props.onOpenChange(false);
                    }}
                  >
                    <div className="truncate text-xs font-medium text-foreground">
                      {entry.title}
                    </div>
                    <div className="truncate text-2xs text-muted-foreground">{entry.url}</div>
                  </button>
                  <span className="opacity-0 group-hover:opacity-100">
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      type="button"
                      aria-label={gt`Remove from history`}
                      onClick={() => removeGlobalVisit(entry.url)}
                    >
                      <X className="size-3" />
                    </Button>
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
