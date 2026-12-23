import { describe, expect, it } from "vite-plus/test";

import {
  SERVER_BROWSER_EXECUTABLE_ENV,
  isFullChromeExecutable,
  sanitizePlatformVersion,
  serverBrowserExecutableOverride,
  serverBrowserFootprintArgs,
} from "./serverBrowserFootprint.ts";

describe("serverBrowserFootprint", () => {
  it("strips cloud and distro kernel suffixes from Linux platformVersion", () => {
    expect(sanitizePlatformVersion("linux", "7.0.0-1021-aws")).toBe("7.0.0");
    expect(sanitizePlatformVersion("linux", "6.8.0-49-generic")).toBe("6.8.0");
    expect(sanitizePlatformVersion("linux", "6.1")).toBe("6.1");
    expect(sanitizePlatformVersion("linux", "custom-kernel")).toBe("");
    expect(sanitizePlatformVersion("darwin", "24.3.0")).toBe("");
    expect(sanitizePlatformVersion("win32", "10.0.26100")).toBe("");
  });

  it("reads T3CODE_SERVER_BROWSER_EXECUTABLE and adds --headless=new for full Chrome", () => {
    expect(serverBrowserExecutableOverride({})).toBeUndefined();
    expect(
      serverBrowserExecutableOverride({ [SERVER_BROWSER_EXECUTABLE_ENV]: "  " }),
    ).toBeUndefined();
    expect(
      serverBrowserExecutableOverride({
        [SERVER_BROWSER_EXECUTABLE_ENV]: " /usr/bin/google-chrome ",
      }),
    ).toBe("/usr/bin/google-chrome");

    expect(isFullChromeExecutable("/home/u/.microcode/tools/chrome-headless-shell")).toBe(false);
    expect(isFullChromeExecutable("C:\\tools\\chrome-headless-shell.exe")).toBe(false);
    expect(isFullChromeExecutable("/usr/bin/google-chrome")).toBe(true);

    expect(serverBrowserFootprintArgs("/tools/chrome-headless-shell")).toEqual([
      "--lang=en-US",
      "--accept-lang=en-US,en",
    ]);
    expect(serverBrowserFootprintArgs("/usr/bin/google-chrome")).toEqual([
      "--lang=en-US",
      "--accept-lang=en-US,en",
      "--headless=new",
    ]);
  });
});
