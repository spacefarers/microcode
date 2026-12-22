import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { type BoardWidget, BOARD_WIDGET_LIMITS, type EnvironmentId } from "@t3tools/contracts";
import { widgetDataMessage, widgetPage } from "@t3tools/shared/fork/widgetPage";
import { T, useGT, useMessages } from "gt-react";
import { AsyncResult, Atom } from "effect/reactivity";
import { EllipsisIcon } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { HtmlRenderDocument } from "../../components/files/BrowserDocumentFrame";
import { Button } from "../../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { partProps } from "./anchors";
import { useSendComment } from "./boardBot";
import { useBoardFrame } from "./ThreadVisual";

const NONE: ReadonlyMap<string, BoardWidget> = new Map();
const UNSEEN = Atom.make(AsyncResult.initial<ReadonlyMap<string, BoardWidget>, never>());
/** This many missed runs in a row and the data is called old. */
const STALE_RUNS = 3;

const onVisibility = (changed: () => void) => {
  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
};
const isVisible = () => document.visibilityState === "visible";

/** Each machine's widgets as last seen, so a window that comes back shows them while it catches up. */
const lastSeen = new Map<EnvironmentId, ReadonlyMap<string, BoardWidget>>();

/**
 * The bot's widgets, oldest first. Holding this is what keeps their scripts running, so a hidden
 * window lets go of it.
 */
export function useBotWidgets(main: EnvironmentThreadShell): readonly BoardWidget[] {
  const { environmentId } = main;
  const visible = useSyncExternalStore(onVisibility, isVisible);
  const live = useAtomValue(
    visible ? serverEnvironment.boardWidgetsLive({ environmentId, input: {} }) : UNSEEN,
  );
  const widgets = AsyncResult.isSuccess(live) ? live.value : (lastSeen.get(environmentId) ?? NONE);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers them past the subscription, which ends with the window's visibility
  useEffect(() => {
    lastSeen.set(environmentId, widgets);
  }, [environmentId, widgets]);
  return [...widgets.values()]
    .filter((widget) => widget.threadId === main.id)
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Tells a widget's page from the one a rewrite replaced. */
export const widgetPageId = ({ threadId, key, view }: BoardWidget) => `${threadId}:${key}:${view}`;

/** Pages report their height as they load; the last one keeps a card from jumping when it returns. */
const heights = new Map<string, number>();
const FIRST_HEIGHT = 80;

/** One widget: the bot's page, fed its data, and an honest line about how current that is. */
export function WidgetView(props: {
  widget: BoardWidget;
  main: EnvironmentThreadShell;
  onOverflow: (pixels: number, render: string) => void;
}) {
  const { widget, main } = props;
  const id = `${widget.threadId}:${widget.key}`;
  const frame = useRef<HTMLIFrameElement>(null);
  const loads = useRef(0);
  const [height, setHeight] = useState(() => heights.get(id) ?? FIRST_HEIGHT);
  const [left, setLeft] = useState(false);
  const page = widgetPage(widget.view);
  useBoardFrame(frame, (pixels) => props.onOverflow(pixels, widgetPageId(widget)));
  const send = () => {
    if (loads.current === 1)
      frame.current?.contentWindow?.postMessage(widgetDataMessage(widget.data), "*");
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands new data to the sandboxed page, which updates in place
  useEffect(send, [widget.data]);
  return (
    <div className="group/widget" {...partProps(`widget:${widget.key}`)}>
      <div
        // The page brings its own 8px gutter, so its content lines up with the card's text.
        className={cn("relative -mx-2", widget.error !== null && "opacity-60")}
        style={{ height }}
      >
        {left ? (
          <p className="px-2 py-3 text-muted-foreground text-xs">
            <T>This widget tried to leave its page, so it was stopped.</T>
          </p>
        ) : (
          <HtmlRenderDocument
            key={widget.view}
            src=""
            srcDoc={page}
            title={widget.key}
            threadRef={undefined}
            frameRef={frame}
            className="block size-full"
            containScroll
            eager
            onContentHeight={(next) => {
              heights.set(id, next);
              setHeight(next);
            }}
            onPageLoad={() => {
              // It loads once. A second load is some other page, which must not get the data.
              loads.current++;
              if (loads.current > 1) setLeft(true);
              else send();
            }}
          />
        )}
      </div>
      <WidgetLine widget={widget} main={main} />
    </div>
  );
}

function WidgetLine(props: { widget: BoardWidget; main: EnvironmentThreadShell }) {
  const gt = useGT();
  const messages = useMessages();
  const { widget, main } = props;
  const { environmentId } = main;
  const { key, threadId, checkedAt, error, paused, script, everySeconds } = widget;
  const now = Date.parse(`${useNowMinute()}Z`);
  const control = useAtomCommand(serverEnvironment.controlBoardWidget, {
    label: "change a widget",
  });
  const sendComment = useSendComment();
  const act = (action: "pause" | "resume" | "refresh" | "remove") =>
    void control({ environmentId, input: { threadId, key, action } });
  const age = checkedAt === null ? null : formatRelativeTimeLabel(checkedAt, undefined, messages);
  const late =
    checkedAt !== null &&
    now - Date.parse(checkedAt) >
      (everySeconds * STALE_RUNS + BOARD_WIDGET_LIMITS.timeoutSeconds) * 1000;
  const state =
    script === null
      ? null
      : paused
        ? age === null
          ? gt`Paused`
          : gt`Paused · data from ${{ age }}`
        : error !== null
          ? age === null
            ? gt`Not updating`
            : gt`Not updating · data from ${{ age }}`
          : late
            ? gt`Old data, from ${{ age: age ?? "" }}`
            : gt`Updated ${{ age: age ?? "" }}`;
  return (
    <div className="flex items-center gap-2 text-2xs text-muted-foreground">
      <p className={cn("min-w-0 flex-1 wrap-anywhere", error !== null && "text-warning")}>
        {state}
      </p>
      <div className="opacity-0 transition-opacity focus-within:opacity-100 group-hover/widget:opacity-100 has-aria-expanded:opacity-100 pointer-coarse:opacity-100">
        <Popover>
          <PopoverTrigger
            render={
              <Button size="icon-xs" variant="ghost" aria-label={gt`Widget ${{ name: key }}`} />
            }
          >
            <EllipsisIcon className="size-3.5" />
          </PopoverTrigger>
          <PopoverPopup side="bottom" align="end" width="lg" padding="compact">
            <div className="flex flex-col gap-2 text-sm">
              <p className="font-medium wrap-anywhere">{key}</p>
              {script === null ? (
                <p className="text-muted-foreground text-xs">
                  <T>It runs nothing: the bot wrote it as it is.</T>
                </p>
              ) : (
                <>
                  <p className="text-muted-foreground text-xs">
                    {gt`Runs every ${{ seconds: everySeconds }} seconds while a Board is open, with this bot's access:`}
                  </p>
                  <pre className="max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap wrap-anywhere">
                    {script}
                  </pre>
                </>
              )}
              {error !== null ? (
                <p className="text-warning text-xs whitespace-pre-wrap wrap-anywhere">{error}</p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {error !== null ? (
                  <Button
                    size="xs"
                    onClick={() =>
                      void sendComment(
                        { environmentId, projectId: main.projectId, thread: threadId },
                        `Your widget "${key}" fails. Please fix it.\n\n${error}`,
                      )
                    }
                  >
                    <T>Ask the bot to fix it</T>
                  </Button>
                ) : null}
                {script === null ? null : (
                  <>
                    <Button size="xs" variant="outline" onClick={() => act("refresh")}>
                      <T>Run now</T>
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => act(paused ? "resume" : "pause")}
                    >
                      {paused ? <T>Resume</T> : <T>Pause</T>}
                    </Button>
                  </>
                )}
                <Button size="xs" variant="outline" onClick={() => act("remove")}>
                  <T>Remove</T>
                </Button>
              </div>
            </div>
          </PopoverPopup>
        </Popover>
      </div>
    </div>
  );
}
