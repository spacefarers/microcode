// oxlint-disable effecttsgo/node-builtin-import -- Manages desktop download entries and OS reveal/open actions.
import * as NodeCrypto from "node:crypto";
import * as DateTime from "effect/DateTime";
import { shell } from "electron";

export type DesktopDownloadState = "progressing" | "completed" | "cancelled" | "interrupted";

export interface DesktopPreviewDownloadItem {
  readonly id: string;
  readonly fileName: string;
  readonly url: string;
  readonly savePath: string;
  readonly mimeType: string;
  readonly receivedBytes: number;
  readonly totalBytes: number;
  readonly state: DesktopDownloadState;
  readonly startedAt: string;
}

type DownloadListener = (items: ReadonlyArray<DesktopPreviewDownloadItem>) => void;

const MAX_DOWNLOAD_ITEMS = 50;

class PreviewDownloadTracker {
  private items: Array<DesktopPreviewDownloadItem> = [];
  private readonly liveItems = new Map<string, Electron.DownloadItem>();
  private readonly listeners = new Set<DownloadListener>();

  private emit(): void {
    const snapshot = [...this.items];
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // Isolate listener failures.
      }
    }
  }

  private upsert(next: DesktopPreviewDownloadItem): void {
    const index = this.items.findIndex((item) => item.id === next.id);
    if (index >= 0) {
      this.items[index] = next;
    } else {
      this.items = [next, ...this.items].slice(0, MAX_DOWNLOAD_ITEMS);
    }
    this.emit();
  }

  track(item: Electron.DownloadItem): string {
    const id = NodeCrypto.randomUUID();
    this.liveItems.set(id, item);
    const startedAt = DateTime.formatIso(DateTime.nowUnsafe());
    const build = (state: DesktopDownloadState): DesktopPreviewDownloadItem => ({
      id,
      fileName: item.getFilename() || "download",
      url: item.getURL(),
      savePath: item.getSavePath(),
      mimeType: item.getMimeType(),
      receivedBytes: item.getReceivedBytes(),
      totalBytes: item.getTotalBytes(),
      state,
      startedAt,
    });

    this.upsert(build("progressing"));

    item.on("updated", (_event, state) => {
      this.upsert(build(state === "interrupted" ? "interrupted" : "progressing"));
    });

    item.once("done", (_event, state) => {
      this.liveItems.delete(id);
      const mapped: DesktopDownloadState =
        state === "completed" ? "completed" : state === "cancelled" ? "cancelled" : "interrupted";
      this.upsert(build(mapped));
    });

    return id;
  }

  updateSavePath(id: string, finalPath: string): void {
    const existing = this.items.find((item) => item.id === id);
    if (!existing) return;
    this.upsert({ ...existing, savePath: finalPath });
  }

  list(): ReadonlyArray<DesktopPreviewDownloadItem> {
    return [...this.items];
  }

  cancel(id: string): void {
    const live = this.liveItems.get(id);
    if (live) live.cancel();
  }

  open(id: string): void {
    const existing = this.items.find((item) => item.id === id);
    if (existing?.savePath) void shell.openPath(existing.savePath);
  }

  showInFolder(id: string): void {
    const existing = this.items.find((item) => item.id === id);
    if (existing?.savePath) shell.showItemInFolder(existing.savePath);
  }

  clear(): void {
    this.items = this.items.filter((item) => item.state === "progressing");
    this.emit();
  }

  subscribe(listener: DownloadListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const previewDownloadTracker = new PreviewDownloadTracker();
