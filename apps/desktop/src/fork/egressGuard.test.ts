import { assert, describe, it } from "@effect/vitest";
import type * as Electron from "electron";

import {
  deniedRequestRule,
  egressGuardUrlPatterns,
  installDesktopEgressGuard,
} from "./egressGuard.ts";

type Listener = (
  details: Electron.OnBeforeRequestListenerDetails,
  callback: (response: Electron.CallbackResponse) => void,
) => void;

function fakeSession() {
  let filter: { urls: Array<string> } | undefined;
  let listener: Listener | undefined;
  const session = {
    webRequest: {
      onBeforeRequest: (f: { urls: Array<string> }, l: Listener) => {
        filter = f;
        listener = l;
      },
    },
  } as unknown as Pick<Electron.Session, "webRequest">;
  const decide = (url: string) => {
    let response: Electron.CallbackResponse | undefined;
    listener!({ url } as Electron.OnBeforeRequestListenerDetails, (r) => {
      response = r;
    });
    return response;
  };
  return { session, filter: () => filter, decide };
}

describe("desktop egress guard", () => {
  it("filters only denylisted hosts, with subdomains where the rule has them", () => {
    const patterns = egressGuardUrlPatterns();
    assert.include(patterns, "https://*.t3.codes/*");
    assert.include(patterns, "wss://*.t3.codes/*");
    assert.include(patterns, "https://u.expo.dev/*");
    assert.include(patterns, "https://github.com/*");
    assert.notInclude(patterns, "https://*/*");
  });

  it.each([
    ["https://app.t3.codes/", "t3-infrastructure"],
    ["wss://relay.t3.codes/v1/ws", "t3-infrastructure"],
    ["https://us.i.posthog.com/e/", "posthog"],
    ["https://github.com/PingDotGG/t3code/releases/latest", "upstream-releases"],
    ["https://github.com/spacefarers/microcode/releases", undefined],
    ["https://app.microcode.yangm.tech/releases/desktop/latest-linux.yml", undefined],
    ["not a url", undefined],
  ])("%s -> %s", (url, ruleId) => {
    assert.strictEqual(deniedRequestRule(url)?.id, ruleId);
  });

  it("cancels denied requests, lets the rest through and reports each block", () => {
    const blocked: Array<string> = [];
    const { session, filter, decide } = fakeSession();
    installDesktopEgressGuard(session, (rule, url) => blocked.push(`${rule.id} ${url}`));

    assert.deepStrictEqual(filter()?.urls, [...egressGuardUrlPatterns()]);
    assert.deepStrictEqual(decide("https://ingest.t3.codes/batch/"), { cancel: true });
    assert.deepStrictEqual(decide("https://github.com/pingdotgg/t3code/pulls"), {});
    assert.deepStrictEqual(blocked, ["t3-infrastructure https://ingest.t3.codes/batch/"]);
  });
});
