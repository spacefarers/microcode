// oxlint-disable effecttsgo/node-builtin-import -- Persists per-profile site permissions beside Chromium's cookies.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

/** Well-known local loopback ports used by desktop SSO authenticators (Okta Verify / FastPass). */
const LOCAL_AUTHENTICATOR_LOOPBACK_PORTS = [8769, 6511, 6512, 6513, 6514, 6515] as const;

export const LOCAL_AUTHENTICATOR_PROXY_BYPASS_RULES: string =
  LOCAL_AUTHENTICATOR_LOOPBACK_PORTS.flatMap((port) => [
    `127.0.0.1:${port}`,
    `localhost:${port}`,
    `[::1]:${port}`,
  ]).join(",");

export type SitePermissionDecision = "allow" | "block";

export interface PersistedSitePermissionsData {
  readonly permissions: Record<string, Record<string, SitePermissionDecision>>;
  readonly externalProtocols: Record<string, Array<string>>;
  readonly clientCertificates: Record<string, string>;
}

export interface SiteOriginPermissionSummary {
  readonly origin: string;
  readonly permissions: Readonly<Record<string, SitePermissionDecision>>;
  readonly externalProtocols: ReadonlyArray<string>;
  readonly clientCertificateFingerprint: string | null;
}

export interface StorageBackedSession {
  readonly storagePath: string | null;
}

const SITE_PERMISSIONS_FILE = "t3code-site-permissions.json";

const emptyPermissionsData = (): PersistedSitePermissionsData => ({
  permissions: {},
  externalProtocols: {},
  clientCertificates: {},
});

export const normalizePermissionOrigin = (rawUrl: string | undefined): string | null => {
  if (!rawUrl) return null;
  const parsed = URL.parse(rawUrl);
  return parsed && parsed.origin !== "null" ? parsed.origin : null;
};

const GREASE_CHARS = [" ", "(", ":", "-", ".", "/", ")", ";", "=", "?", "_"];
const GREASE_VERSIONS = ["8", "99", "24"];

/** Low-entropy Client Hints matching real Google Chrome on this Chromium major version. */
export const chromeLowEntropyClientHints = (
  chromeVersion: string,
  platform: NodeJS.Platform,
): Record<string, string> => {
  const major = Number.parseInt(chromeVersion, 10) || 152;
  const grease = `"Not${GREASE_CHARS[major % 11]}A${GREASE_CHARS[(major + 1) % 11]}Brand";v="${GREASE_VERSIONS[major % 3]}"`;
  const chromium = `"Chromium";v="${major}"`;
  const googleChrome = `"Google Chrome";v="${major}"`;
  const list =
    major % 3 === 0
      ? `${grease}, ${chromium}, ${googleChrome}`
      : major % 3 === 1
        ? `${chromium}, ${googleChrome}, ${grease}`
        : `${googleChrome}, ${grease}, ${chromium}`;
  return {
    "sec-ch-ua": list,
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": `"${platform === "darwin" ? "macOS" : platform === "win32" ? "Windows" : "Linux"}"`,
  };
};

/** Full CDP Emulation.setUserAgentOverride payload matching real Google Chrome. */
export const chromeUserAgentOverrideParams = (
  userAgent: string,
  chromeVersion: string,
  platform: NodeJS.Platform,
  arch: string,
) => {
  const major = String(Number.parseInt(chromeVersion, 10) || 152);
  const fullVersion = /^\d+(?:\.\d+){1,3}$/.test(chromeVersion) ? chromeVersion : `${major}.0.0.0`;
  const greaseBrand = `Not${GREASE_CHARS[Number(major) % 11]}A${GREASE_CHARS[(Number(major) + 1) % 11]}Brand`;
  const greaseVersion = GREASE_VERSIONS[Number(major) % 3] ?? "99";
  const brands = (versionFor: (v: string) => string) => [
    { brand: "Chromium", version: versionFor(major) },
    { brand: "Google Chrome", version: versionFor(major) },
    { brand: greaseBrand, version: versionFor(greaseVersion) },
  ];
  return {
    userAgent,
    userAgentMetadata: {
      brands: brands((v) => v),
      fullVersionList: brands((v) => (v === major ? fullVersion : `${v}.0.0.0`)),
      platform: platform === "darwin" ? "macOS" : platform === "win32" ? "Windows" : "Linux",
      platformVersion: platform === "linux" ? NodeOS.release() : "15.0.0",
      architecture: arch.startsWith("arm") ? "arm" : "x86",
      bitness: arch.endsWith("64") ? "64" : "32",
      model: "",
      mobile: false,
      wow64: false,
    },
  };
};

interface SessionPermissionsRecord {
  readonly file: string | null;
  data: PersistedSitePermissionsData;
  writeChain: Promise<void>;
}

/** Per-Session persistent site permissions, external-protocol allowlists, and mTLS client certs. */
export class SitePermissionsStore {
  private readonly records = new WeakMap<StorageBackedSession, SessionPermissionsRecord>();

  async attach(browserSession: StorageBackedSession): Promise<void> {
    if (this.records.has(browserSession)) return;
    const file =
      browserSession.storagePath == null
        ? null
        : NodePath.join(browserSession.storagePath, SITE_PERMISSIONS_FILE);
    let data = emptyPermissionsData();
    if (file !== null) {
      try {
        const raw = await NodeFSP.readFile(file, "utf8");
        const parsed = JSON.parse(raw) as Partial<PersistedSitePermissionsData> | null;
        if (parsed && typeof parsed === "object") {
          data = {
            permissions:
              parsed.permissions && typeof parsed.permissions === "object"
                ? { ...parsed.permissions }
                : {},
            externalProtocols:
              parsed.externalProtocols && typeof parsed.externalProtocols === "object"
                ? { ...parsed.externalProtocols }
                : {},
            clientCertificates:
              parsed.clientCertificates && typeof parsed.clientCertificates === "object"
                ? { ...parsed.clientCertificates }
                : {},
          };
        }
      } catch {
        data = emptyPermissionsData();
      }
    }
    this.records.set(browserSession, { file, data, writeChain: Promise.resolve() });
  }

  private ensureRecord(browserSession: StorageBackedSession): SessionPermissionsRecord {
    let record = this.records.get(browserSession);
    if (!record) {
      const file =
        browserSession.storagePath == null
          ? null
          : NodePath.join(browserSession.storagePath, SITE_PERMISSIONS_FILE);
      record = { file, data: emptyPermissionsData(), writeChain: Promise.resolve() };
      this.records.set(browserSession, record);
    }
    return record;
  }

  private persist(record: SessionPermissionsRecord): void {
    if (record.file === null) return;
    const target = record.file;
    const isEmpty =
      Object.keys(record.data.permissions).length === 0 &&
      Object.keys(record.data.externalProtocols).length === 0 &&
      Object.keys(record.data.clientCertificates).length === 0;
    const snapshot = isEmpty ? null : JSON.stringify(record.data, null, 2);
    record.writeChain = record.writeChain
      .then(async () => {
        if (snapshot === null) {
          await NodeFSP.rm(target, { force: true });
        } else {
          await NodeFSP.mkdir(NodePath.dirname(target), { recursive: true });
          await NodeFSP.writeFile(target, snapshot, "utf8");
        }
      })
      .catch(() => undefined);
  }

  async flush(browserSession: StorageBackedSession): Promise<void> {
    await this.records.get(browserSession)?.writeChain;
  }

  getPermission(
    browserSession: StorageBackedSession,
    origin: string,
    permission: string,
  ): SitePermissionDecision | undefined {
    return this.ensureRecord(browserSession).data.permissions[origin]?.[permission];
  }

  setPermission(
    browserSession: StorageBackedSession,
    origin: string,
    permission: string,
    decision: SitePermissionDecision | null,
  ): void {
    const record = this.ensureRecord(browserSession);
    const current = { ...record.data.permissions[origin] };
    if (decision === null) {
      delete current[permission];
    } else {
      current[permission] = decision;
    }
    const nextPermissions = { ...record.data.permissions };
    if (Object.keys(current).length === 0) {
      delete nextPermissions[origin];
    } else {
      nextPermissions[origin] = current;
    }
    record.data = { ...record.data, permissions: nextPermissions };
    this.persist(record);
  }

  isExternalProtocolAllowed(
    browserSession: StorageBackedSession,
    origin: string,
    protocol: string,
  ): boolean {
    const list = this.ensureRecord(browserSession).data.externalProtocols[origin];
    return Array.isArray(list) && list.includes(protocol);
  }

  allowExternalProtocol(
    browserSession: StorageBackedSession,
    origin: string,
    protocol: string,
  ): void {
    const record = this.ensureRecord(browserSession);
    const existing = new Set(record.data.externalProtocols[origin] ?? []);
    existing.add(protocol);
    record.data = {
      ...record.data,
      externalProtocols: {
        ...record.data.externalProtocols,
        [origin]: [...existing],
      },
    };
    this.persist(record);
  }

  revokeExternalProtocol(
    browserSession: StorageBackedSession,
    origin: string,
    protocol: string,
  ): void {
    const record = this.ensureRecord(browserSession);
    const existing = (record.data.externalProtocols[origin] ?? []).filter((p) => p !== protocol);
    const next = { ...record.data.externalProtocols };
    if (existing.length === 0) delete next[origin];
    else next[origin] = existing;
    record.data = { ...record.data, externalProtocols: next };
    this.persist(record);
  }

  getClientCertificate(browserSession: StorageBackedSession, origin: string): string | undefined {
    return this.ensureRecord(browserSession).data.clientCertificates[origin];
  }

  setClientCertificate(
    browserSession: StorageBackedSession,
    origin: string,
    fingerprint: string | null,
  ): void {
    const record = this.ensureRecord(browserSession);
    const next = { ...record.data.clientCertificates };
    if (fingerprint === null) delete next[origin];
    else next[origin] = fingerprint;
    record.data = { ...record.data, clientCertificates: next };
    this.persist(record);
  }

  getOriginSummary(
    browserSession: StorageBackedSession,
    rawUrl: string,
  ): SiteOriginPermissionSummary {
    const origin = normalizePermissionOrigin(rawUrl) ?? rawUrl;
    const record = this.ensureRecord(browserSession);
    return {
      origin,
      permissions: { ...record.data.permissions[origin] },
      externalProtocols: [...(record.data.externalProtocols[origin] ?? [])],
      clientCertificateFingerprint: record.data.clientCertificates[origin] ?? null,
    };
  }

  clearOrigin(browserSession: StorageBackedSession, rawUrl: string): void {
    const origin = normalizePermissionOrigin(rawUrl) ?? rawUrl;
    const record = this.ensureRecord(browserSession);
    const permissions = { ...record.data.permissions };
    delete permissions[origin];
    const externalProtocols = { ...record.data.externalProtocols };
    delete externalProtocols[origin];
    const clientCertificates = { ...record.data.clientCertificates };
    delete clientCertificates[origin];
    record.data = { permissions, externalProtocols, clientCertificates };
    this.persist(record);
  }

  clearAll(browserSession: StorageBackedSession): void {
    const record = this.ensureRecord(browserSession);
    record.data = emptyPermissionsData();
    this.persist(record);
  }
}

export const sitePermissionsStore = new SitePermissionsStore();
