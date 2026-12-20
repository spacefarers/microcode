import { describe, expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

import {
  BUILD_CHECK_ALLOWLIST,
  deniedEgressHost,
  deniedEgressRule,
} from "@t3tools/shared/fork/phoneHomeDenylist";

import { connectTarget, EgressBlockedError, guardFetch } from "./egressGuard.ts";

describe("phone-home denylist", () => {
  it.each([
    ["https://ingest.t3.codes/batch/", "t3-infrastructure"],
    ["https://us.i.posthog.com/e/", "posthog"],
    ["https://api.axiom.co/v1/traces", "axiom"],
    ["https://t2.gstatic.com/faviconV2?url=x", "google-favicons"],
    ["https://github.com/PingDotGG/t3code/releases/download/v0.1.17/t3.tgz", "upstream-releases"],
    ["https://registry.npmjs.org/t3/latest", "upstream-npm-package"],
    ["https://raw.githubusercontent.com/pingdotgg/t3code/main/model-manifest.json", undefined],
    ["https://registry.npmjs.org/t3code-cli", undefined],
    ["https://api.openai.com/v1/models", undefined],
  ])("%s -> %s", (url, ruleId) => {
    expect(deniedEgressRule(new URL(url))?.id).toBe(ruleId);
  });

  it("blocks only host-wide rules by host alone", () => {
    expect(deniedEgressHost("relay.t3.codes.")?.id).toBe("t3-infrastructure");
    expect(deniedEgressHost("github.com")).toBeUndefined();
  });
});

describe("guardFetch", () => {
  it("rejects denied URLs like a network failure and passes the rest through", async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => new Response("ok"));
    const report = vi.fn();
    const guarded = guardFetch(fetchFn, report);

    const error = await guarded(new Request("https://ingest.t3.codes/batch/")).catch((e) => e);
    expect(error).toBeInstanceOf(TypeError);
    expect((error as TypeError).cause).toBeInstanceOf(EgressBlockedError);
    expect(report).toHaveBeenCalledOnce();

    await guarded("https://example.com/");
    expect(fetchFn).toHaveBeenCalledOnce();
  });
});

describe("connectTarget", () => {
  it("prefers the TLS servername and ignores IPC paths", () => {
    expect(connectTarget([{ host: "1.2.3.4", servername: "ingest.t3.codes", port: 443 }])).toBe(
      "ingest.t3.codes",
    );
    expect(connectTarget([443, "relay.t3.codes"])).toBe("relay.t3.codes");
    expect(connectTarget(["/tmp/socket"])).toBeUndefined();
  });
});

describe("build check allowlist", () => {
  const allowed = (text: string) => BUILD_CHECK_ALLOWLIST.some(({ pattern }) => pattern.test(text));

  it("allows the bundled denylist's own rules but not real endpoints", () => {
    expect(
      allowed('{id:"axiom",reason:"relay and mobile telemetry",host:"axiom.co",subdomains:!0}'),
    ).toBe(true);
    expect(allowed('{reason:"x",host:"us.i.posthog.com"}')).toBe(false);
    expect(allowed('fetch("https://ingest.t3.codes/batch/")')).toBe(false);
  });
});
