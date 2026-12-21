import type { DesktopPreviewDownloadItem } from "@t3tools/contracts";
import { Download, ExternalLink, FolderOpen, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { T, useGT } from "gt-react";

import { previewBridge } from "~/components/preview/previewBridge";
import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { Separator } from "~/components/ui/separator";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";

const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
};

export function BrowserDownloadsPopover() {
  const gt = useGT();
  const [items, setItems] = useState<ReadonlyArray<DesktopPreviewDownloadItem>>([]);
  const [open, setOpen] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to desktop download events over IPC
  useEffect(() => {
    const downloadsApi = previewBridge?.downloads;
    if (!downloadsApi) return;
    let active = true;
    void downloadsApi
      .list()
      .then((initial) => {
        if (active) setItems(initial);
      })
      .catch(() => undefined);
    const unsubscribe = downloadsApi.onChange((next) => {
      if (active) setItems(next);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const downloadsApi = previewBridge?.downloads;
  if (!downloadsApi || items.length === 0) return null;

  const activeCount = items.filter((item) => item.state === "progressing").length;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <SharedTooltipTrigger
        render={
          <PopoverTrigger
            render={
              <Button
                variant={open ? "secondary" : "ghost"}
                size="icon-xs"
                type="button"
                aria-label={gt`Downloads`}
                className="relative"
              />
            }
          />
        }
        label={gt`Downloads`}
      >
        <Download className={cn("size-3.5", activeCount > 0 && "text-primary")} />
        {activeCount > 0 ? (
          <span className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-primary" />
        ) : null}
      </SharedTooltipTrigger>

      <PopoverPopup align="end" width="md" padding="compact" sideOffset={6}>
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-foreground">
              <T>Downloads</T>
            </span>
            <Button
              variant="ghost-muted"
              size="xs"
              type="button"
              onClick={() => void downloadsApi.clear().catch(() => undefined)}
            >
              <Trash2 className="size-3" />
              <T>Clear</T>
            </Button>
          </div>

          <Separator />

          <div className="flex max-h-72 flex-col gap-2 overflow-y-auto">
            {items.map((item) => {
              const percent =
                item.totalBytes > 0
                  ? Math.min(100, Math.round((item.receivedBytes / item.totalBytes) * 100))
                  : 0;
              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-1 rounded-md border border-border/60 bg-muted/30 p-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-foreground">
                      {item.fileName}
                    </span>
                    <div className="flex shrink-0 items-center gap-0.5">
                      {item.state === "progressing" ? (
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          type="button"
                          aria-label={gt`Cancel download`}
                          onClick={() => void downloadsApi.cancel(item.id).catch(() => undefined)}
                        >
                          <X className="size-3" />
                        </Button>
                      ) : item.state === "completed" ? (
                        <>
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            type="button"
                            aria-label={gt`Open file`}
                            onClick={() => void downloadsApi.open(item.id).catch(() => undefined)}
                          >
                            <ExternalLink className="size-3" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            type="button"
                            aria-label={gt`Show in folder`}
                            onClick={() =>
                              void downloadsApi.showInFolder(item.id).catch(() => undefined)
                            }
                          >
                            <FolderOpen className="size-3" />
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </div>

                  {item.state === "progressing" ? (
                    <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  ) : null}

                  <div className="flex items-center justify-between text-2xs tabular-nums text-muted-foreground">
                    <span>
                      {item.state === "progressing"
                        ? item.totalBytes > 0
                          ? `${formatBytes(item.receivedBytes)} / ${formatBytes(item.totalBytes)}`
                          : formatBytes(item.receivedBytes)
                        : item.state === "completed"
                          ? formatBytes(item.totalBytes || item.receivedBytes)
                          : item.state === "cancelled"
                            ? gt`Cancelled`
                            : gt`Interrupted`}
                    </span>
                    {item.state === "progressing" && item.totalBytes > 0 ? (
                      <span>{percent}%</span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
