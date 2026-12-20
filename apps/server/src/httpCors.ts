import { ORCHESTRATION_PROTOCOL_HEADER } from "@t3tools/contracts";
import { URL_SCHEME, URL_SCHEME_DEV } from "@t3tools/shared/productIdentity"; // microcode

export const browserApiCorsAllowedMethods = ["GET", "POST", "OPTIONS"] as const;
export const browserApiCorsAllowedHeaders = [
  "authorization",
  "b3",
  "traceparent",
  "content-type",
  "content-encoding",
  "dpop",
  "if-none-match",
  "if-modified-since",
  ORCHESTRATION_PROTOCOL_HEADER,
] as const;
export const browserApiCorsExposedHeaders = ["etag"] as const;

// microcode: the fork's desktop schemes, never T3 Code's.
export const DESKTOP_RENDERER_ORIGINS = [`${URL_SCHEME}://app`, `${URL_SCHEME_DEV}://app`] as const;

/** MCP refuses every browser Origin with 403, so the browser CORS layer must not answer for it. */
export const MCP_HTTP_PATH = "/mcp";
