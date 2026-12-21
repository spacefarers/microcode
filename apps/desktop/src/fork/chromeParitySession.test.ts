// oxlint-disable effecttsgo/node-builtin-import -- Unit tests use temporary folders for persisted site permissions.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  chromeLowEntropyClientHints,
  chromeUserAgentOverrideParams,
  LOCAL_AUTHENTICATOR_PROXY_BYPASS_RULES,
  SitePermissionsStore,
} from "./chromeParityStore.ts";

describe("chromeParityStore", () => {
  const tempDirs: Array<string> = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await NodeFSP.rm(dir, { recursive: true, force: true });
    }
  });

  it("emits Google Chrome and Chromium brands in low-entropy client hints", () => {
    const hints = chromeLowEntropyClientHints("152.0.7977.169", "darwin");
    expect(hints["sec-ch-ua"]).toContain('"Google Chrome";v="152"');
    expect(hints["sec-ch-ua"]).toContain('"Chromium";v="152"');
    expect(hints["sec-ch-ua-mobile"]).toBe("?0");
    expect(hints["sec-ch-ua-platform"]).toBe('"macOS"');
  });

  it("builds full Chrome userAgentMetadata for CDP Emulation.setUserAgentOverride", () => {
    const params = chromeUserAgentOverrideParams(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36",
      "152.0.7977.169",
      "darwin",
      "arm64",
    );
    expect(params.userAgentMetadata.platform).toBe("macOS");
    expect(params.userAgentMetadata.architecture).toBe("arm");
    expect(params.userAgentMetadata.bitness).toBe("64");
    expect(params.userAgentMetadata.brands.map((b) => b.brand)).toContain("Google Chrome");
    expect(params.userAgentMetadata.fullVersionList).toContainEqual({
      brand: "Google Chrome",
      version: "152.0.7977.169",
    });
  });

  it("keeps Okta Verify / FastPass loopback authenticator ports direct", () => {
    expect(LOCAL_AUTHENTICATOR_PROXY_BYPASS_RULES).toContain("127.0.0.1:8769");
    expect(LOCAL_AUTHENTICATOR_PROXY_BYPASS_RULES).toContain("localhost:8769");
    expect(LOCAL_AUTHENTICATOR_PROXY_BYPASS_RULES).toContain("[::1]:8769");
  });

  it("persists site permissions, external protocol allowlists, and mTLS client certs across restarts", async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "microcode-site-perms-"));
    tempDirs.push(dir);
    const makeFakeSession = () => ({ storagePath: dir });

    const firstStore = new SitePermissionsStore();
    const firstSession = makeFakeSession();
    await firstStore.attach(firstSession);

    firstStore.setPermission(firstSession, "https://company.okta.com", "notifications", "allow");
    firstStore.allowExternalProtocol(
      firstSession,
      "https://company.okta.com",
      "com-okta-authenticator:",
    );
    firstStore.setClientCertificate(firstSession, "https://company.okta.com", "sha256/device-cert");
    await firstStore.flush(firstSession);

    const reloadedStore = new SitePermissionsStore();
    const secondSession = makeFakeSession();
    await reloadedStore.attach(secondSession);

    expect(
      reloadedStore.getPermission(secondSession, "https://company.okta.com", "notifications"),
    ).toBe("allow");
    expect(
      reloadedStore.isExternalProtocolAllowed(
        secondSession,
        "https://company.okta.com",
        "com-okta-authenticator:",
      ),
    ).toBe(true);
    expect(reloadedStore.getClientCertificate(secondSession, "https://company.okta.com")).toBe(
      "sha256/device-cert",
    );

    reloadedStore.revokeExternalProtocol(
      secondSession,
      "https://company.okta.com",
      "com-okta-authenticator:",
    );
    expect(
      reloadedStore.isExternalProtocolAllowed(
        secondSession,
        "https://company.okta.com",
        "com-okta-authenticator:",
      ),
    ).toBe(false);

    reloadedStore.clearAll(secondSession);
    await reloadedStore.flush(secondSession);
    expect(reloadedStore.getOriginSummary(secondSession, "https://company.okta.com/login")).toEqual(
      {
        origin: "https://company.okta.com",
        permissions: {},
        externalProtocols: [],
        clientCertificateFingerprint: null,
      },
    );
  });
});
