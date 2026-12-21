// oxlint-disable effecttsgo/node-builtin-import -- Probes installed external browsers on disk and launches via OS command when Microcode is default browser.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { app, shell } from "electron";

const MAC_EXTERNAL_BROWSERS = [
  "Google Chrome",
  "Arc",
  "Safari",
  "Brave Browser",
  "Firefox",
  "Microsoft Edge",
  "Dia",
  "Helium",
  "Chromium",
  "Zen",
  "Vivaldi",
] as const;

const LINUX_EXTERNAL_BROWSERS = [
  "google-chrome",
  "google-chrome-stable",
  "chromium",
  "chromium-browser",
  "brave-browser",
  "firefox",
] as const;

const isHttpUrl = (rawUrl: string): boolean => {
  try {
    const { protocol } = new URL(rawUrl);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

const isMicrocodeDefaultBrowser = (): boolean => {
  try {
    return (
      typeof app?.isDefaultProtocolClient === "function" && app.isDefaultProtocolClient("https")
    );
  } catch {
    return false;
  }
};

const findMacExternalBrowserApp = (): string | null => {
  const roots = [
    "/Applications",
    "/System/Applications",
    NodePath.join(NodeOS.homedir(), "Applications"),
  ];
  for (const name of MAC_EXTERNAL_BROWSERS) {
    for (const root of roots) {
      const candidate = NodePath.join(root, `${name}.app`);
      if (NodeFS.existsSync(candidate)) return candidate;
    }
  }
  return null;
};

const spawnDetached = (command: string, args: ReadonlyArray<string>): Promise<boolean> =>
  new Promise((resolve) => {
    try {
      const child = NodeChildProcess.spawn(command, [...args], {
        detached: true,
        stdio: "ignore",
      });
      child.once("error", () => resolve(false));
      child.once("spawn", () => {
        child.unref();
        resolve(true);
      });
    } catch {
      resolve(false);
    }
  });

/**
 * Opens an http(s) URL in a real external browser. When Microcode itself is the OS default
 * browser, bypasses LaunchServices' default handler (which would loop right back into Microcode)
 * and launches Chrome/Arc/Safari/etc. directly.
 */
export const openInExternalBrowser = async (
  rawUrl: string,
  platform?: NodeJS.Platform,
): Promise<boolean> => {
  if (!isHttpUrl(rawUrl)) return false;

  if (isMicrocodeDefaultBrowser()) {
    const isMac =
      platform === "darwin" ||
      (platform === undefined && NodeFS.existsSync("/System/Applications/Safari.app"));
    if (isMac) {
      const appPath = findMacExternalBrowserApp();
      if (appPath !== null) {
        const opened = await spawnDetached("open", ["-a", appPath, rawUrl]);
        if (opened) return true;
      }
    } else if (platform === "linux" || (platform === undefined && NodeFS.existsSync("/proc"))) {
      for (const bin of LINUX_EXTERNAL_BROWSERS) {
        const opened = await spawnDetached(bin, [rawUrl]);
        if (opened) return true;
      }
    }
  }

  return shell.openExternal(rawUrl).then(
    () => true,
    () => false,
  );
};
