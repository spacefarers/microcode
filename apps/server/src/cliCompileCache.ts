// oxlint-disable effecttsgo/node-builtin-import -- Runs before the CLI's Effect runtime loads.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DESKTOP_USER_DATA_DIR_NAMES } from "@t3tools/shared/productIdentity"; // microcode
import { enableRuntimeCompileCache } from "../../../scripts/lib/compile-cache.ts";

export function enableCliCompileCache(): void {
  try {
    const cacheRoot =
      process.env.XDG_CACHE_HOME ||
      // oxlint-disable-next-line t3code/no-global-process-runtime -- Runs before the CLI's Effect runtime loads.
      (process.platform === "linux" ? NodePath.join(NodeOS.homedir(), ".cache") : NodeOS.tmpdir());
    // microcode: same folder as the desktop's compileCache.ts, never T3 Code's (pruned below).
    const directory = NodePath.join(
      cacheRoot,
      DESKTOP_USER_DATA_DIR_NAMES.production,
      "compile-cache",
    );
    if (process.env.APPIMAGE) {
      // AppImage paths change each launch. Older shims cached anyway, filling Node's engine folders.
      for (const entry of NodeFS.readdirSync(directory, { withFileTypes: true })) {
        if (entry.isDirectory() && /^v\d/.test(entry.name)) {
          NodeFS.rmSync(NodePath.join(directory, entry.name), { recursive: true, force: true });
        }
      }
      return;
    }
    enableRuntimeCompileCache(directory);
  } catch {}
}
