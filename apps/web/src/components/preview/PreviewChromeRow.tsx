import { RefreshIcon } from "~/components/ui/refresh-icon";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Clock,
  ExternalLink,
  MousePointerClick,
  PictureInPicture2,
  Star,
} from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useState,
} from "react";
import { T, useGT } from "gt-react";

import { Button } from "~/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import { Tooltip, TooltipTrigger } from "~/components/ui/tooltip";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { rankOmniboxSuggestions, useBrowserLibraryStore } from "~/fork/browserBookmarksStore"; // microcode
import { cn } from "~/lib/utils";
import { preloadThreadPreviewMiniPlayer } from "./ThreadPreviewMiniPlayerHost";

interface Props {
  url: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  refreshDisabled: boolean;
  inputDisabled?: boolean | undefined;
  /** Owned by the caller so its shortcut handler can focus the address bar directly. */
  urlInputRef: RefObject<HTMLInputElement | null>;
  onBack: () => void;
  onForward: () => void;
  onRefresh: () => void;
  onStopLoading: () => void;
  onSubmit: (url: string) => void;
  onOpenInBrowser?: (() => void) | undefined;
  onCapture?: ((record: boolean) => void) | undefined;
  captureDisabled?: boolean | undefined;
  recording?: boolean | undefined;
  onPictureInPicture?: (() => void) | undefined;
  pictureInPicture?: boolean | undefined;
  pictureInPictureDisabled?: boolean | undefined;
  onPickElement?: (() => void) | undefined;
  pickActive?: boolean | undefined;
  pickDisabled?: boolean | undefined;
  pickDisabledReason?: string | undefined;
  trailingActions?: ReactNode;
  leadingActions?: ReactNode;
  leadingAddressAddon?: ReactNode; // microcode
  trailingAddressAddon?: ReactNode; // microcode
}

const NOOP = () => {};

export function PreviewChromeRow({
  url,
  loading,
  canGoBack,
  canGoForward,
  refreshDisabled,
  inputDisabled,
  urlInputRef: inputRef,
  onBack,
  onForward,
  onRefresh,
  onStopLoading,
  onSubmit,
  onOpenInBrowser,
  onCapture,
  captureDisabled,
  recording,
  onPictureInPicture,
  pictureInPicture,
  pictureInPictureDisabled,
  onPickElement,
  pickActive,
  pickDisabled,
  pickDisabledReason,
  trailingActions,
  leadingActions,
  leadingAddressAddon, // microcode
  trailingAddressAddon, // microcode
}: Props) {
  const gt = useGT();
  const [draft, setDraft] = useState(url);
  const [inputFocused, setInputFocused] = useState(false);
  const [selectedSuggestionIndex, setSelectedSuggestionIndex] = useState(-1); // microcode
  const bookmarks = useBrowserLibraryStore((state) => state.bookmarks); // microcode
  const globalHistory = useBrowserLibraryStore((state) => state.globalHistory); // microcode
  const suggestions =
    inputFocused && !inputDisabled
      ? rankOmniboxSuggestions({ query: draft, bookmarks, globalHistory, limit: 6 })
      : []; // microcode
  const activeSuggestion =
    selectedSuggestionIndex >= 0 && selectedSuggestionIndex < suggestions.length
      ? suggestions[selectedSuggestionIndex]
      : undefined;

  const submit = (event?: FormEvent | KeyboardEvent) => {
    event?.preventDefault();
    const next = (activeSuggestion?.url ?? draft).trim();
    if (next.length === 0) return;
    setSelectedSuggestionIndex(-1);
    onSubmit(next);
    inputRef.current?.blur();
  };

  return (
    <div className="relative">
      <form
        onSubmit={submit}
        className="flex h-10 min-h-10 shrink-0 items-center gap-1 border-b border-border/60 bg-background px-2 in-data-[preview-panel-mode=inline]:mb-3 in-data-[preview-panel-mode=inline]:h-7 in-data-[preview-panel-mode=inline]:min-h-7 in-data-[preview-panel-mode=inline]:border-b-transparent"
        data-surface-subheader
      >
        <div className="flex items-center gap-0.5" role="group" aria-label={gt`Navigation`}>
          <SharedTooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={canGoBack ? onBack : NOOP}
                disabled={!canGoBack}
                aria-label={gt({ context: "browser navigation" })`Back`}
                type="button"
              />
            }
            label={
              <>
                <T context="browser navigation">Back</T>
              </>
            }
          >
            <ArrowLeft />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={canGoForward ? onForward : NOOP}
                disabled={!canGoForward}
                aria-label={gt({ context: "browser navigation" })`Forward`}
                type="button"
              />
            }
            label={
              <>
                <T context="browser navigation">Forward</T>
              </>
            }
          >
            <ArrowRight />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={refreshDisabled ? NOOP : loading ? onStopLoading : onRefresh}
                disabled={refreshDisabled}
                aria-label={loading ? gt({ context: "stop loading the page" })`Stop` : gt`Refresh`}
                type="button"
              />
            }
            label={loading ? gt({ context: "stop loading the page" })`Stop` : gt`Refresh`}
          >
            <RefreshIcon refreshing={loading} />
          </SharedTooltipTrigger>
        </div>

        {leadingActions}

        <InputGroup variant="ghost" className="group/address relative h-7 flex-1">
          {leadingAddressAddon && !inputFocused ? (
            <InputGroupAddon align="inline-start">{leadingAddressAddon}</InputGroupAddon>
          ) : null}
          <Tooltip>
            <TooltipTrigger
              render={
                <InputGroupInput
                  ref={inputRef}
                  value={inputFocused ? draft : url}
                  onChange={(event) => {
                    setDraft(event.target.value);
                    setSelectedSuggestionIndex(-1);
                  }}
                  onFocus={() => {
                    setDraft(url);
                    setSelectedSuggestionIndex(-1);
                    setInputFocused(true);
                    queueMicrotask(() => inputRef.current?.select());
                  }}
                  onBlur={() => {
                    setInputFocused(false);
                    setSelectedSuggestionIndex(-1);
                  }}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229) {
                      // A trusted Enter would still submit the form implicitly.
                      if (event.key === "Enter") event.preventDefault();
                      return;
                    }
                    if (event.key === "ArrowDown" && suggestions.length > 0) {
                      event.preventDefault();
                      setSelectedSuggestionIndex((current) =>
                        current + 1 >= suggestions.length ? 0 : current + 1,
                      );
                      return;
                    }
                    if (event.key === "ArrowUp" && suggestions.length > 0) {
                      event.preventDefault();
                      setSelectedSuggestionIndex((current) =>
                        current <= 0 ? suggestions.length - 1 : current - 1,
                      );
                      return;
                    }
                    if (event.key === "Enter") submit(event);
                    if (event.key === "Escape") {
                      event.preventDefault();
                      setDraft(url);
                      setSelectedSuggestionIndex(-1);
                      inputRef.current?.blur();
                    }
                  }}
                  placeholder={gt`Search or enter URL`}
                  aria-label={gt`Search or enter URL`}
                  data-workspace-focus-default
                  spellCheck={false}
                  disabled={inputDisabled}
                  data-preview-url-input
                  size="sm"
                />
              }
            />
          </Tooltip>
          {(onOpenInBrowser || trailingAddressAddon) && !inputFocused ? (
            <InputGroupAddon align="inline-end">
              {trailingAddressAddon}
              {onOpenInBrowser ? (
                <span className="pointer-events-none flex opacity-0 transition-opacity focus-within:pointer-events-auto focus-within:opacity-100 group-hover/address:pointer-events-auto group-hover/address:opacity-100">
                  <SharedTooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        onClick={onOpenInBrowser}
                        aria-label={gt`Open in system browser`}
                        type="button"
                      />
                    }
                    label={
                      <>
                        <T>Open in system browser</T>
                      </>
                    }
                  >
                    <ExternalLink />
                  </SharedTooltipTrigger>
                </span>
              ) : null}
            </InputGroupAddon>
          ) : null}
          {/* microcode: Chrome-style Omnibox autocomplete dropdown */}
          {suggestions.length > 0 ? (
            <div
              role="listbox"
              aria-label={gt`Address bar suggestions`}
              className="absolute left-0 right-0 top-full z-50 mt-1 flex flex-col overflow-hidden rounded-lg border border-border bg-popover p-1 shadow-lg"
            >
              {suggestions.map((suggestion, index) => (
                <button
                  key={`${suggestion.kind}:${suggestion.url}`}
                  type="button"
                  role="option"
                  aria-selected={index === selectedSuggestionIndex}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    setInputFocused(false);
                    setSelectedSuggestionIndex(-1);
                    onSubmit(suggestion.url);
                    inputRef.current?.blur();
                  }}
                  className={cn(
                    "flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                    index === selectedSuggestionIndex
                      ? "bg-accent text-accent-foreground"
                      : "hover:bg-accent/60",
                  )}
                >
                  {suggestion.kind === "bookmark" ? (
                    <Star className="size-3 shrink-0 fill-primary text-primary" />
                  ) : (
                    <Clock className="size-3 shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                    {suggestion.title}
                  </span>
                  <span className="max-w-48 truncate text-2xs text-muted-foreground">
                    {suggestion.url}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </InputGroup>

        {onPickElement ? (
          <SharedTooltipTrigger
            render={
              <Button
                variant={pickActive ? "secondary" : "ghost"}
                size="icon-xs"
                onClick={pickDisabled ? undefined : onPickElement}
                aria-disabled={pickDisabled || undefined}
                aria-description={
                  pickDisabled && pickDisabledReason ? pickDisabledReason : undefined
                }
                aria-label={pickActive ? gt`Cancel annotation` : gt`Annotate preview`}
                aria-pressed={pickActive ? "true" : "false"}
                type="button"
              />
            }
            label={
              pickDisabled && pickDisabledReason
                ? pickDisabledReason
                : pickActive
                  ? gt`Cancel annotation (Esc)`
                  : gt`Annotate elements, regions, and drawings`
            }
          >
            <MousePointerClick className={cn(pickActive && "text-primary")} />
          </SharedTooltipTrigger>
        ) : null}
        {onCapture ? (
          <SharedTooltipTrigger
            render={
              <Button
                variant={recording ? "secondary" : "ghost"}
                size="icon-xs"
                onClick={(event) => onCapture(event.shiftKey)}
                aria-label={recording ? gt`Stop recording` : gt`Capture screenshot`}
                type="button"
                className="relative"
                disabled={captureDisabled}
              />
            }
            label={recording ? gt`Stop recording` : gt`Screenshot · Shift-click to record`}
          >
            <Camera className={cn(recording && "text-destructive")} />
            {recording ? (
              <span className="absolute right-0.5 top-0.5 size-1.5 motion-safe:animate-status-pulse rounded-full bg-destructive" />
            ) : null}
          </SharedTooltipTrigger>
        ) : null}
        {onPictureInPicture ? (
          <SharedTooltipTrigger
            render={
              <Button
                variant={pictureInPicture ? "secondary" : "ghost"}
                size="icon-xs"
                onPointerEnter={
                  pictureInPictureDisabled ? undefined : preloadThreadPreviewMiniPlayer
                }
                onFocus={pictureInPictureDisabled ? undefined : preloadThreadPreviewMiniPlayer}
                onClick={onPictureInPicture}
                aria-label={
                  pictureInPicture ? gt`Close floating preview` : gt`Float preview over chat`
                }
                aria-pressed={pictureInPicture ? "true" : "false"}
                type="button"
                disabled={pictureInPictureDisabled}
              />
            }
            label={pictureInPicture ? gt`Close floating preview` : gt`Float preview over chat`}
          >
            <PictureInPicture2 className={cn(pictureInPicture && "text-primary")} />
          </SharedTooltipTrigger>
        ) : null}
        {trailingActions}
      </form>
      <div
        aria-hidden
        data-loading={loading}
        className="preview-loading-progress pointer-events-none absolute bottom-0 left-0 z-10 h-0.5 w-full origin-left rounded-r-full bg-primary"
        style={{ boxShadow: "0 0 6px 1px var(--color-ring)" }}
      />
    </div>
  );
}
