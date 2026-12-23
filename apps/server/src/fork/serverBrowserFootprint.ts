// microcode: align chrome-headless-shell's observable browser footprint with desktop Chrome.

export const SERVER_BROWSER_EXECUTABLE_ENV = "T3CODE_SERVER_BROWSER_EXECUTABLE";
export const DEFAULT_ACCEPT_LANGUAGE = "en-US,en";

export function serverBrowserExecutableOverride(
  env: Readonly<Record<string, string | undefined>>,
): string | undefined {
  const value = env[SERVER_BROWSER_EXECUTABLE_ENV]?.trim();
  return value ? value : undefined;
}

export function isFullChromeExecutable(executablePath: string): boolean {
  const base = (executablePath.split(/[/\\]/).pop() ?? "").toLowerCase();
  return !base.startsWith("chrome-headless-shell");
}

export function serverBrowserFootprintArgs(executablePath: string): ReadonlyArray<string> {
  return [
    "--lang=en-US",
    `--accept-lang=${DEFAULT_ACCEPT_LANGUAGE}`,
    ...(isFullChromeExecutable(executablePath) ? ["--headless=new"] : []),
  ];
}

/**
 * Strip cloud/distro kernel suffixes (for example `7.0.0-1021-aws`) so
 * `Sec-CH-UA-Platform-Version` matches desktop Chrome's numeric version format.
 */
export function sanitizePlatformVersion(platform: NodeJS.Platform, release: string): string {
  if (platform !== "linux") return "";
  return /^\d+(?:\.\d+){0,2}/.exec(release.trim())?.[0] ?? "";
}

/**
 * Installed on new documents after `installPdfDocumentNavigation` has already inspected the
 * initial `about:blank`, so server PDF interception keeps working while web pages see a
 * desktop-Chrome footprint. Each patch is a no-op when running on full Chrome.
 */
export const CHROME_FOOTPRINT_SCRIPT = `(() => {
  const nativeStrings = new WeakMap();
  const originalToString = Function.prototype.toString;
  const markNative = (fn, label) => {
    nativeStrings.set(fn, "function " + label + "() { [native code] }");
    return fn;
  };
  const patchedToString = markNative(function toString() {
    const label = nativeStrings.get(this);
    if (label !== undefined) return label;
    return originalToString.call(this);
  }, "toString");
  try {
    Object.defineProperty(Function.prototype, "toString", {
      value: patchedToString,
      writable: true,
      configurable: true,
    });
  } catch {}

  if (!("chrome" in window)) {
    const startMs = Math.round(performance.timeOrigin || Date.now());
    const startSec = startMs / 1000;
    const chromeObj = {
      app: {
        isInstalled: false,
        InstallState: {
          DISABLED: "disabled",
          INSTALLED: "installed",
          NOT_INSTALLED: "not_installed",
        },
        RunningState: {
          CANNOT_RUN: "cannot_run",
          READY_TO_RUN: "ready_to_run",
          RUNNING: "running",
        },
        getDetails: markNative(function getDetails() { return null; }, "getDetails"),
        getIsInstalled: markNative(function getIsInstalled() { return false; }, "getIsInstalled"),
        installState: markNative(function installState(cb) {
          if (typeof cb === "function") cb("not_installed");
        }, "installState"),
        runningState: markNative(function runningState() { return "cannot_run"; }, "runningState"),
      },
      csi: markNative(function csi() {
        const now = performance.now();
        return {
          onloadT: startMs + Math.round(now),
          pageT: Math.round(now * 1000) / 1000,
          startE: startMs,
          tran: 15,
        };
      }, "csi"),
      loadTimes: markNative(function loadTimes() {
        const nowSec = (performance.timeOrigin + performance.now()) / 1000;
        const nav = performance.getEntriesByType?.("navigation")?.[0];
        const proto = (nav && nav.nextHopProtocol) || "h2";
        return {
          commitLoadTime: startSec,
          connectionInfo: proto,
          finishDocumentLoadTime: nowSec,
          finishLoadTime: nowSec,
          firstPaintAfterLoadTime: 0,
          firstPaintTime: nowSec,
          navigationType: "Other",
          npnNegotiatedProtocol: proto,
          requestTime: startSec,
          startLoadTime: startSec,
          wasAlternateProtocolAvailable: false,
          wasFetchedViaSpdy: proto === "h2" || proto === "h3",
          wasNpnNegotiated: proto === "h2" || proto === "h3",
        };
      }, "loadTimes"),
    };
    try {
      Object.defineProperty(window, "chrome", {
        value: chromeObj,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    } catch {}
  }

  if (navigator.plugins && navigator.plugins.length === 0) {
    try {
      const pdfSpecs = [
        "PDF Viewer",
        "Chrome PDF Viewer",
        "Chromium PDF Viewer",
        "Microsoft Edge PDF Viewer",
        "WebKit built-in PDF",
      ];
      const mimeSpecs = [
        { type: "application/pdf", suffixes: "pdf", description: "Portable Document Format" },
        { type: "text/pdf", suffixes: "pdf", description: "Portable Document Format" },
      ];

      const makeMime = (spec, plugin) => {
        const mime = Object.create(MimeType.prototype);
        Object.defineProperties(mime, {
          type: { value: spec.type, enumerable: true },
          suffixes: { value: spec.suffixes, enumerable: true },
          description: { value: spec.description, enumerable: true },
          enabledPlugin: { value: plugin, enumerable: true },
        });
        return mime;
      };

      const plugins = Object.create(PluginArray.prototype);
      const mimeTypes = Object.create(MimeTypeArray.prototype);
      const pluginList = [];

      pdfSpecs.forEach((name, index) => {
        const plugin = Object.create(Plugin.prototype);
        const pluginMimes = mimeSpecs.map((spec) => makeMime(spec, plugin));
        pluginMimes.forEach((mime, mimeIndex) => {
          Object.defineProperty(plugin, mimeIndex, { value: mime, enumerable: true });
          Object.defineProperty(plugin, mime.type, { value: mime, enumerable: false });
        });
        Object.defineProperties(plugin, {
          name: { value: name, enumerable: true },
          filename: { value: "internal-pdf-viewer", enumerable: true },
          description: { value: "Portable Document Format", enumerable: true },
          length: { value: pluginMimes.length, enumerable: true },
          item: {
            value: markNative(function item(i) { return pluginMimes[i] ?? null; }, "item"),
          },
          namedItem: {
            value: markNative(
              function namedItem(key) { return pluginMimes.find((m) => m.type === key) ?? null; },
              "namedItem",
            ),
          },
          [Symbol.iterator]: {
            value: markNative(function values() { return pluginMimes[Symbol.iterator](); }, "values"),
          },
        });
        pluginList.push(plugin);
        Object.defineProperty(plugins, index, { value: plugin, enumerable: true });
        Object.defineProperty(plugins, name, { value: plugin, enumerable: false });
      });

      Object.defineProperties(plugins, {
        length: { value: pluginList.length, enumerable: true },
        item: {
          value: markNative(function item(i) { return pluginList[i] ?? null; }, "item"),
        },
        namedItem: {
          value: markNative(
            function namedItem(key) { return pluginList.find((p) => p.name === key) ?? null; },
            "namedItem",
          ),
        },
        refresh: { value: markNative(function refresh() {}, "refresh") },
        [Symbol.iterator]: {
          value: markNative(function values() { return pluginList[Symbol.iterator](); }, "values"),
        },
      });

      const primaryPlugin = pluginList[0];
      const topMimes = mimeSpecs.map((spec) => makeMime(spec, primaryPlugin));
      topMimes.forEach((mime, index) => {
        Object.defineProperty(mimeTypes, index, { value: mime, enumerable: true });
        Object.defineProperty(mimeTypes, mime.type, { value: mime, enumerable: false });
      });
      Object.defineProperties(mimeTypes, {
        length: { value: topMimes.length, enumerable: true },
        item: {
          value: markNative(function item(i) { return topMimes[i] ?? null; }, "item"),
        },
        namedItem: {
          value: markNative(
            function namedItem(key) { return topMimes.find((m) => m.type === key) ?? null; },
            "namedItem",
          ),
        },
        [Symbol.iterator]: {
          value: markNative(function values() { return topMimes[Symbol.iterator](); }, "values"),
        },
      });

      Object.defineProperty(Navigator.prototype, "plugins", {
        get: markNative(function pluginsGetter() { return plugins; }, "get plugins"),
        enumerable: true,
        configurable: true,
      });
      Object.defineProperty(Navigator.prototype, "mimeTypes", {
        get: markNative(function mimeTypesGetter() { return mimeTypes; }, "get mimeTypes"),
        enumerable: true,
        configurable: true,
      });
      Object.defineProperty(Navigator.prototype, "pdfViewerEnabled", {
        get: markNative(function pdfViewerEnabledGetter() { return true; }, "get pdfViewerEnabled"),
        enumerable: true,
        configurable: true,
      });
    } catch {}
  }

  if (typeof Notification === "function" && Notification.permission === "denied") {
    try {
      Object.defineProperty(Notification, "permission", {
        get: markNative(function permissionGetter() { return "default"; }, "get permission"),
        enumerable: true,
        configurable: true,
      });
    } catch {}
  }

  if (
    typeof NetworkInformation === "function" &&
    navigator.connection &&
    navigator.connection.rtt === 0 &&
    navigator.connection.downlink > 0
  ) {
    try {
      Object.defineProperty(NetworkInformation.prototype, "rtt", {
        get: markNative(function rttGetter() { return 50; }, "get rtt"),
        enumerable: true,
        configurable: true,
      });
    } catch {}
  }
})();`;
