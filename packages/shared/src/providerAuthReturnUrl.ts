import { isLoopbackHost } from "./preview.ts";
import { HOSTED_APP_URL, URL_SCHEME, URL_SCHEME_DEV } from "./productIdentity.ts"; // microcode

export function providerAuthReturnUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    // microcode: the fork's desktop schemes and its hosted app, if one is configured.
    const desktop =
      [`${URL_SCHEME}:`, `${URL_SCHEME_DEV}:`].includes(url.protocol) && url.host === "app";
    const web =
      ["http:", "https:"].includes(url.protocol) &&
      (isLoopbackHost(url.hostname) ||
        (HOSTED_APP_URL !== null && url.origin === new URL(HOSTED_APP_URL).origin));
    if (
      url.username ||
      url.password ||
      (!desktop && !web) ||
      (url.pathname !== "/welcome" &&
        url.pathname !== "/settings" &&
        !url.pathname.startsWith("/settings/"))
    )
      return undefined;
    for (const key of Array.from(url.searchParams.keys())) {
      if (
        url.pathname === "/welcome" ||
        !["machine", "project", "checkout", "environmentId", "instanceId"].includes(key)
      ) {
        url.searchParams.delete(key);
      }
    }
    if (url.pathname !== "/welcome" || !/^#agents:[\w-]+$/u.test(url.hash)) url.hash = "";
    return url.toString();
  } catch {
    return undefined;
  }
}
