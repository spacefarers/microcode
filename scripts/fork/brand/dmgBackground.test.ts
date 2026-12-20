// oxlint-disable effecttsgo/node-builtin-import -- Reads checked-in files; no Effect runtime needed.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { expect, it } from "vite-plus/test";

import { REPO_ROOT } from "./brandText.ts";
import {
  DMG_CHANNELS,
  MICROCODE_DMG_BACKGROUND_DIR,
  UPSTREAM_DMG_BACKGROUND_DIR,
  dmgBackgroundFile,
  microcodeDmgBackground,
} from "./dmgBackground.ts";

const read = (relative: string) => NodeFS.readFileSync(NodePath.join(REPO_ROOT, relative), "utf8");

it("keeps the DMG backgrounds in step with upstream's (`generate-assets.ts --dmg` rebuilds them)", () => {
  for (const channel of DMG_CHANNELS) {
    const file = dmgBackgroundFile(channel);
    const upstream = read(`${UPSTREAM_DMG_BACKGROUND_DIR}/${file}`);
    expect(
      read(`${MICROCODE_DMG_BACKGROUND_DIR}/${file}`) === microcodeDmgBackground(upstream),
    ).toBe(true);
  }
});
