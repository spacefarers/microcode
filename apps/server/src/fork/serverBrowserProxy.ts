// microcode: optional proxy for server-hosted preview browsers, keeping loopback previews direct.

export const SERVER_BROWSER_PROXY_ENV = "T3CODE_SERVER_BROWSER_PROXY";
export const SERVER_BROWSER_PROXY_BYPASS_ENV = "T3CODE_SERVER_BROWSER_PROXY_BYPASS";
export const SERVER_BROWSER_PROXY_USERNAME_ENV = "T3CODE_SERVER_BROWSER_PROXY_USERNAME";
export const SERVER_BROWSER_PROXY_PASSWORD_ENV = "T3CODE_SERVER_BROWSER_PROXY_PASSWORD";

export const SERVER_BROWSER_PROXY_ARGS: ReadonlyArray<string> = [
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
];

const DEFAULT_LOOPBACK_BYPASS = ["localhost", "127.0.0.1", "::1", "[::1]", "*.localhost"] as const;

const SCHEME_NORMALIZATIONS: Readonly<Record<string, string>> = {
  "http:": "http:",
  "https:": "https:",
  "socks4:": "socks4:",
  "socks4a:": "socks4:",
  "socks5:": "socks5:",
  "socks5h:": "socks5:",
};

export interface ServerBrowserProxy {
  readonly server: string;
  readonly bypass: string;
  readonly username?: string;
  readonly password?: string;
}

const decodeCredential = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const parseBypass = (raw: string | undefined): string => {
  const custom = (raw ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  if (custom.includes("<-loopback>")) {
    return [...new Set(custom)].join(",");
  }
  return [...new Set([...DEFAULT_LOOPBACK_BYPASS, ...custom])].join(",");
};

export function serverBrowserProxy(
  env: Readonly<Record<string, string | undefined>>,
): ServerBrowserProxy | undefined {
  const raw = env[SERVER_BROWSER_PROXY_ENV]?.trim();
  if (!raw) return undefined;

  const candidate = raw.includes("://") ? raw : `http://${raw}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(
      `Invalid ${SERVER_BROWSER_PROXY_ENV}: expected a proxy URL such as http://host:port.`,
    );
  }

  const protocol = SCHEME_NORMALIZATIONS[parsed.protocol.toLowerCase()];
  if (!protocol || !parsed.hostname) {
    throw new Error(
      `Invalid ${SERVER_BROWSER_PROXY_ENV}: expected an http, https, socks4, or socks5 proxy URL with a host.`,
    );
  }

  const username =
    env[SERVER_BROWSER_PROXY_USERNAME_ENV]?.trim() ||
    (parsed.username ? decodeCredential(parsed.username) : undefined);
  const password =
    env[SERVER_BROWSER_PROXY_PASSWORD_ENV] !== undefined &&
    env[SERVER_BROWSER_PROXY_PASSWORD_ENV] !== ""
      ? env[SERVER_BROWSER_PROXY_PASSWORD_ENV]
      : parsed.password
        ? decodeCredential(parsed.password)
        : undefined;

  return {
    server: `${protocol}//${parsed.host}`,
    bypass: parseBypass(env[SERVER_BROWSER_PROXY_BYPASS_ENV]),
    ...(username !== undefined ? { username } : {}),
    ...(password !== undefined ? { password } : {}),
  };
}
