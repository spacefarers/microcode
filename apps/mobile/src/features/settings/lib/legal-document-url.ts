// microcode: the fork's notice (MICROCODE.md) and privacy statement replace T3 Code's legal site.
import { RELEASE_REPOSITORY_URL } from "@t3tools/shared/productIdentity";

const PRIVACY_POLICY_URL = `${RELEASE_REPOSITORY_URL}/blob/HEAD/docs/user/telemetry.md`;
export const LEGAL_URL = `${RELEASE_REPOSITORY_URL}/blob/HEAD/MICROCODE.md`;

const ALLOWED_LEGAL_DOCUMENT_URLS = [LEGAL_URL, PRIVACY_POLICY_URL] as const;

function webDocumentIdentity(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;

    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    return `${url.origin}${pathname}`;
  } catch {
    return null;
  }
}

const ALLOWED_LEGAL_DOCUMENT_IDENTITIES = new Set(
  ALLOWED_LEGAL_DOCUMENT_URLS.map(webDocumentIdentity).filter(
    (value): value is string => value !== null,
  ),
);

export function isLegalDocumentUrl(value: string): boolean {
  const identity = webDocumentIdentity(value);
  return identity !== null && ALLOWED_LEGAL_DOCUMENT_IDENTITIES.has(identity);
}
