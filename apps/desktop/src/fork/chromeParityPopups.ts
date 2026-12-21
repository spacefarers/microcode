// oxlint-disable effecttsgo/node-builtin-import -- Uses node:path for save dialog default paths.
import * as NodePath from "node:path";
import type { BrowserWindow as BrowserWindowType, IpcMainEvent, WebContents } from "electron";
import { app, BrowserWindow, dialog } from "electron";

import { WINDOW_PROMPT_CHANNEL } from "../preview/GuestProtocol.ts";
import { promptWindowInput } from "./chromeParitySession.ts";

const MAX_NESTED_POPUP_DEPTH = 2;

const popupOriginLabel = (rawUrl: string): string => {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "https:") return `🔒 ${parsed.host}`;
    if (parsed.protocol === "http:") return `⚠ ${parsed.host}`;
    return "";
  } catch {
    return "";
  }
};

const syncPopupTitle = (popup: BrowserWindowType): void => {
  if (popup.isDestroyed()) return;
  const wc = popup.webContents;
  if (wc.isDestroyed()) return;
  const origin = popupOriginLabel(wc.getURL());
  const pageTitle = wc.getTitle().trim();
  if (!origin) return;
  const formatted = pageTitle && !pageTitle.includes(origin) ? `${origin} · ${pageTitle}` : origin;
  popup.setTitle(formatted);
};

/** Installs synchronous `window.prompt(message, defaultValue)` support on a preview WebContents. */
export const attachWindowPromptHandler = (
  contents: WebContents,
  platform: NodeJS.Platform,
): (() => void) => {
  let promptPending = false;
  const onPrompt = (event: IpcMainEvent, rawMessage: unknown, rawDefaultValue: unknown) => {
    const frame = event.senderFrame;
    if (
      promptPending ||
      contents.isDestroyed() ||
      !frame ||
      (frame !== contents.mainFrame && frame.top !== contents.mainFrame)
    ) {
      event.returnValue = null;
      return;
    }
    const origin =
      frame.origin && frame.origin !== "null" ? frame.origin : contents.getURL() || "Page";
    const message = typeof rawMessage === "string" ? rawMessage : "";
    const defaultValue = typeof rawDefaultValue === "string" ? rawDefaultValue : "";
    promptPending = true;
    void promptWindowInput(contents, origin, message, defaultValue, platform)
      .then((value) => {
        event.returnValue = value;
      })
      .catch(() => {
        event.returnValue = null;
      })
      .finally(() => {
        promptPending = false;
      });
  };
  contents.ipc.on(WINDOW_PROMPT_CHANNEL, onPrompt);
  return () => {
    if (!contents.isDestroyed()) {
      contents.ipc.off(WINDOW_PROMPT_CHANNEL, onPrompt);
    }
  };
};

export interface PopupConfigureOptions {
  readonly hostPlatform: NodeJS.Platform;
  readonly depth: number;
  readonly popupWindowOptions: Electron.BrowserWindowConstructorOptions;
  readonly resolveWindowOpenAction: (details: {
    readonly url: string;
    readonly disposition: Electron.HandlerDetails["disposition"];
    readonly postBody?: Electron.PostBody;
  }) => "popup" | "new-tab" | "navigate" | "deny";
  readonly syncMenuShortcuts: (contents: WebContents, input: Electron.Input) => void;
  readonly attachPasskeys: (contents: WebContents) => () => void;
  readonly onOpenLink: (url: string, background: boolean) => void;
}

/** Configures OAuth/SSO popup windows with origin titles, passkeys, prompt(), shortcuts, and bounded nested popups. */
export const configurePopupWindow = (
  popup: BrowserWindowType,
  options: PopupConfigureOptions,
): void => {
  const wc = popup.webContents;
  wc.setIgnoreMenuShortcuts(true);

  const detachPasskeys = options.attachPasskeys(wc);
  const detachPrompt = attachWindowPromptHandler(wc, options.hostPlatform);

  const updateTitle = () => syncPopupTitle(popup);
  wc.on("did-navigate", updateTitle);
  wc.on("did-navigate-in-page", updateTitle);
  wc.on("page-title-updated", (event) => {
    event.preventDefault();
    updateTitle();
  });
  updateTitle();

  wc.setWindowOpenHandler((details) => {
    const action = options.resolveWindowOpenAction(details);
    if (action === "popup") {
      if (options.depth >= MAX_NESTED_POPUP_DEPTH) return { action: "deny" };
      return { action: "allow", overrideBrowserWindowOptions: options.popupWindowOptions };
    }
    if (action === "deny") return { action: "deny" };
    if (action === "new-tab") {
      options.onOpenLink(details.url, details.disposition === "background-tab");
      return { action: "deny" };
    }
    // External protocol (e.g. com-okta-authenticator://, slack://, mailto:) or form POST
    void wc.loadURL(details.url).catch(() => undefined);
    return { action: "deny" };
  });

  wc.on("did-create-window", (child) => {
    configurePopupWindow(child, { ...options, depth: options.depth + 1 });
  });

  const isMac = options.hostPlatform === "darwin";
  wc.on("before-input-event", (event, input) => {
    options.syncMenuShortcuts(wc, input);
    if (input.type !== "keyDown" || input.isComposing) return;
    const mod = isMac ? input.meta && !input.control : input.control && !input.meta;
    const key = input.key.toLowerCase();
    if (mod && !input.alt && key === "r") {
      event.preventDefault();
      if (input.shift) wc.reloadIgnoringCache();
      else wc.reload();
      return;
    }
    if (mod && !input.alt && !input.shift && key === "w") {
      event.preventDefault();
      if (!popup.isDestroyed()) popup.close();
      return;
    }
    if (mod && !input.alt && !input.shift && key === "p") {
      event.preventDefault();
      wc.print();
      return;
    }
    if (
      (isMac && input.meta && input.alt && !input.control && key === "i") ||
      (!isMac && input.control && input.shift && !input.alt && key === "i")
    ) {
      event.preventDefault();
      if (wc.isDevToolsOpened()) wc.closeDevTools();
      else wc.openDevTools({ mode: "detach" });
      return;
    }
    if (
      (isMac && input.meta && !input.control && !input.alt && !input.shift && key === "[") ||
      (!isMac && input.alt && !input.control && !input.meta && key === "arrowleft")
    ) {
      event.preventDefault();
      if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
      return;
    }
    if (
      (isMac && input.meta && !input.control && !input.alt && !input.shift && key === "]") ||
      (!isMac && input.alt && !input.control && !input.meta && key === "arrowright")
    ) {
      event.preventDefault();
      if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    }
  });

  wc.once("destroyed", () => {
    detachPasskeys();
    detachPrompt();
  });
};

/** Prompts for a file path and saves a preview WebContents as HTMLComplete (like Chrome ⌘S). */
export const saveWebContentsPage = async (
  contents: WebContents,
  platform: NodeJS.Platform,
  ownerWindow?: BrowserWindowType,
): Promise<boolean> => {
  if (contents.isDestroyed()) return false;
  const rawTitle = (contents.getTitle() || "page").replace(/[\\/:*?"<>|]+/g, "_").trim() || "page";
  const defaultPath = NodePath.join(app.getPath("downloads"), `${rawTitle.slice(0, 80)}.html`);
  const options: Electron.SaveDialogOptions = {
    defaultPath,
    filters: [
      { name: "Webpage, Complete", extensions: ["html", "htm"] },
      { name: "Webpage, Single File (MHTML)", extensions: ["mhtml"] },
    ],
  };
  const { canceled, filePath } =
    ownerWindow && !ownerWindow.isDestroyed() && platform !== "win32"
      ? await dialog.showSaveDialog(ownerWindow, options)
      : await dialog.showSaveDialog(options);
  if (canceled || !filePath || contents.isDestroyed()) return false;
  const saveType = filePath.toLowerCase().endsWith(".mhtml") ? "MHTML" : "HTMLComplete";
  await contents.savePage(filePath, saveType);
  return true;
};

/** Opens a detached, sandboxed Chromium `view-source:` window for the given page URL. */
export const openViewSourceWindow = (contents: WebContents): void => {
  if (contents.isDestroyed()) return;
  const url = contents.getURL();
  if (!url || url === "about:blank") return;
  const sourceWindow = new BrowserWindow({
    width: 960,
    height: 720,
    title: `view-source:${url}`,
    autoHideMenuBar: true,
    webPreferences: {
      session: contents.session,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  sourceWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  void sourceWindow.loadURL(`view-source:${url}`).catch(() => undefined);
};
