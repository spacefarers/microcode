// Outbound HTTP for the Node relay. APNs accepts only HTTP/2, which Node's fetch does not speak
// before Node 26, so those origins get an h2 dispatcher. Everything else stays on HTTP/1.1, as the
// server does, to avoid uncaught idle-timeout errors on h2 streams in Node 26's undici
// (https://github.com/nodejs/undici/issues/5936).
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Undici from "undici";

export interface OutboundHttpOptions {
  /** Origins that require HTTP/2. */
  readonly http2Origins: ReadonlySet<string>;
}

export const APNS_ORIGINS: ReadonlySet<string> = new Set([
  "https://api.push.apple.com",
  "https://api.sandbox.push.apple.com",
]);

const requestOrigin = (input: unknown): string | undefined => {
  try {
    if (typeof input === "string") return new URL(input).origin;
    if (input instanceof URL) return input.origin;
    if (typeof input === "object" && input !== null && "url" in input) {
      return new URL(String(input.url)).origin;
    }
  } catch {
    return undefined;
  }
  return undefined;
};

export const makeFetch = (options: OutboundHttpOptions): typeof globalThis.fetch => {
  const http1 = new Undici.Agent({ allowH2: false });
  const http2 = new Undici.Agent({ allowH2: true });
  const fetch = (input: unknown, init?: RequestInit) => {
    const origin = requestOrigin(input);
    const dispatcher = origin !== undefined && options.http2Origins.has(origin) ? http2 : http1;
    return Undici.fetch(input as Undici.RequestInfo, {
      ...(init as Undici.RequestInit | undefined),
      dispatcher,
    });
  };
  return fetch as unknown as typeof globalThis.fetch;
};

/**
 * Node 26's built-in fetch (used by the Clerk SDK) negotiates HTTP/2; keep it on HTTP/1.1 too.
 * Older Node bundles an undici whose dispatcher API differs from this one, and already uses HTTP/1.1.
 */
export const keepBuiltinFetchOnHttp1 = (bundledUndiciVersion: string | undefined) => {
  if (Number.parseInt(bundledUndiciVersion ?? "", 10) >= 8) {
    Undici.setGlobalDispatcher(new Undici.Agent({ allowH2: false }));
  }
};

/** `HttpClient` backed by `makeFetch`. */
export const layer = (options: OutboundHttpOptions = { http2Origins: APNS_ORIGINS }) =>
  FetchHttpClient.layer.pipe(
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, makeFetch(options))),
  );
