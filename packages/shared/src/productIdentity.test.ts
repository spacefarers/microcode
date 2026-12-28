// oxlint-disable effecttsgo/node-builtin-import -- reads standalone fork files that cannot import this module
// microcode: files that must inline identity values (no module imports) stay in step with it.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";

import {
  RELEASE_REPOSITORY_URL,
  STATE_DIR_NAME,
  URL_SCHEME,
  URL_SCHEME_DEV,
  URL_SCHEME_PROTOCOL_PATTERN,
} from "./productIdentity.ts";

const repoRoot = NodePath.resolve(import.meta.dirname, "../../..");
const read = (relativePath: string) =>
  NodeFS.readFileSync(NodePath.join(repoRoot, relativePath), "utf8");

describe("productIdentity", () => {
  it("matches every app channel's scheme and nothing else", () => {
    assert.isTrue(URL_SCHEME_PROTOCOL_PATTERN.test(`${URL_SCHEME}:`));
    assert.isTrue(URL_SCHEME_PROTOCOL_PATTERN.test(`${URL_SCHEME_DEV}:`));
    assert.isFalse(URL_SCHEME_PROTOCOL_PATTERN.test("t3code:"));
  });

  it("keeps the standalone npm launcher's copies in step", () => {
    const launcher = read("scripts/npm-launcher/t3.mjs");
    assert.include(launcher, `const STATE_DIR_NAME = ${JSON.stringify(STATE_DIR_NAME)};`);
    assert.include(
      launcher,
      `const RELEASE_REPOSITORY_URL = ${JSON.stringify(RELEASE_REPOSITORY_URL)};`,
    );
  });

  it("keeps the iOS widget's inlined deep-link scheme in step", () => {
    // AgentActivity.tsx is type-only after iOS Live Activities were removed.
    const source = read("apps/mobile/src/widgets/AgentActivityWidget.tsx");
    assert.include(source, `\`${URL_SCHEME}://`);
    assert.notInclude(source, "`t3code://");
  });

  it("keeps Android notifications' inlined fallback scheme in step", () => {
    const source = read(
      "apps/mobile/modules/t3-agent-notifications/android/src/main/java/expo/modules/t3agentnotifications/AgentNotifications.kt",
    );
    assert.include(source, `prefs.getString("scheme", "${URL_SCHEME}") ?: "${URL_SCHEME}"`);
    assert.notInclude(source, '"t3code"');
  });
});
