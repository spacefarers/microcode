import { describe, expect, it } from "vite-plus/test";

import {
  SERVER_BROWSER_PROXY_BYPASS_ENV,
  SERVER_BROWSER_PROXY_ENV,
  SERVER_BROWSER_PROXY_PASSWORD_ENV,
  SERVER_BROWSER_PROXY_USERNAME_ENV,
  serverBrowserProxy,
} from "./serverBrowserProxy.ts";

describe("serverBrowserProxy", () => {
  it("returns undefined when unset or blank", () => {
    expect(serverBrowserProxy({})).toBeUndefined();
    expect(serverBrowserProxy({ [SERVER_BROWSER_PROXY_ENV]: "   " })).toBeUndefined();
  });

  it("parses an IP-allowlisted proxy URL and preserves loopback bypasses", () => {
    expect(
      serverBrowserProxy({
        [SERVER_BROWSER_PROXY_ENV]: "http://us-pr.oxylabs.io:10001",
      }),
    ).toEqual({
      server: "http://us-pr.oxylabs.io:10001",
      bypass: "localhost,127.0.0.1,::1,[::1],*.localhost",
    });
  });

  it("defaults bare host:port to http and normalizes socks5h to socks5", () => {
    expect(
      serverBrowserProxy({
        [SERVER_BROWSER_PROXY_ENV]: "proxy.example.test:8080",
      }),
    ).toEqual({
      server: "http://proxy.example.test:8080",
      bypass: "localhost,127.0.0.1,::1,[::1],*.localhost",
    });

    expect(
      serverBrowserProxy({
        [SERVER_BROWSER_PROXY_ENV]: "socks5h://proxy.example.test:1080",
      }),
    ).toEqual({
      server: "socks5://proxy.example.test:1080",
      bypass: "localhost,127.0.0.1,::1,[::1],*.localhost",
    });
  });

  it("extracts URL credentials out of server and lets env credentials override", () => {
    expect(
      serverBrowserProxy({
        [SERVER_BROWSER_PROXY_ENV]: "http://user%40corp:p%40ss%3A1@proxy.example.test:7777",
      }),
    ).toEqual({
      server: "http://proxy.example.test:7777",
      bypass: "localhost,127.0.0.1,::1,[::1],*.localhost",
      username: "user@corp",
      password: "p@ss:1",
    });

    expect(
      serverBrowserProxy({
        [SERVER_BROWSER_PROXY_ENV]: "http://old:old@proxy.example.test:7777",
        [SERVER_BROWSER_PROXY_USERNAME_ENV]: "new-user",
        [SERVER_BROWSER_PROXY_PASSWORD_ENV]: "new-pass",
      }),
    ).toEqual({
      server: "http://proxy.example.test:7777",
      bypass: "localhost,127.0.0.1,::1,[::1],*.localhost",
      username: "new-user",
      password: "new-pass",
    });
  });

  it("merges custom bypass rules and respects explicit <-loopback>", () => {
    expect(
      serverBrowserProxy({
        [SERVER_BROWSER_PROXY_ENV]: "http://proxy.example.test:7777",
        [SERVER_BROWSER_PROXY_BYPASS_ENV]: "*.okta.com, localhost, .corp.internal",
      }),
    ).toEqual({
      server: "http://proxy.example.test:7777",
      bypass: "localhost,127.0.0.1,::1,[::1],*.localhost,*.okta.com,.corp.internal",
    });

    expect(
      serverBrowserProxy({
        [SERVER_BROWSER_PROXY_ENV]: "http://proxy.example.test:7777",
        [SERVER_BROWSER_PROXY_BYPASS_ENV]: "<-loopback>, *.internal",
      }),
    ).toEqual({
      server: "http://proxy.example.test:7777",
      bypass: "<-loopback>,*.internal",
    });
  });

  it("rejects malformed or unsupported proxy URLs without leaking credentials", () => {
    expect(() =>
      serverBrowserProxy({
        [SERVER_BROWSER_PROXY_ENV]: "ftp://secret-user:super-secret-pass@proxy.example.test:21",
      }),
    ).toThrow(SERVER_BROWSER_PROXY_ENV);

    let message = "";
    try {
      serverBrowserProxy({
        [SERVER_BROWSER_PROXY_ENV]: "http://secret-user:super-secret-pass@:invalid",
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain(SERVER_BROWSER_PROXY_ENV);
    expect(message).not.toContain("super-secret-pass");
  });
});
