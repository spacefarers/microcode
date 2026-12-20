// oxlint-disable effecttsgo/node-builtin-import -- Reads checked-in files; no Effect runtime needed.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { BRAND_ASSET_PATHS } from "../../lib/brand-assets.ts";
import { REPO_ROOT } from "./brandText.ts";
import { GLYPH } from "./mark.ts";

const read = (relative: string) => NodeFS.readFileSync(NodePath.join(REPO_ROOT, relative), "utf8");

describe("Microcode mark", () => {
  it("is the glyph both T3Wordmark components draw", () => {
    for (const component of [
      "apps/web/src/components/T3Wordmark.tsx",
      "apps/mobile/src/components/T3Wordmark.tsx",
    ]) {
      expect(read(component)).toContain(`d="${GLYPH.mu}${GLYPH.cursor}"`);
    }
  });

  it("has every icon the brand asset map points at", () => {
    for (const path of Object.values(BRAND_ASSET_PATHS)) {
      expect(path.startsWith("assets/microcode/")).toBe(true);
      expect(NodeFS.existsSync(NodePath.join(REPO_ROOT, path))).toBe(true);
    }
  });
});
