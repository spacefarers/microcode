// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date -- Host-side simulator diagnostics for the screenshot harness, which uses Node APIs directly.
// microcode: when an iOS showcase scene never reports ready, keep what the simulator showed and
// the app's recent unified log, so a CI failure can be diagnosed from the uploaded artifact.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);

export async function captureIosShowcaseFailure(options: {
  readonly udid: string;
  readonly processName: string;
  readonly directory: string;
  readonly scene: string;
}): Promise<void> {
  const prefix = NodePath.join(options.directory, `${options.scene}-not-ready-${Date.now()}`);
  await NodeFSP.mkdir(options.directory, { recursive: true });
  const steps: ReadonlyArray<readonly [string, () => Promise<unknown>]> = [
    [
      "screenshot",
      () => execFile("xcrun", ["simctl", "io", options.udid, "screenshot", `${prefix}.png`]),
    ],
    [
      "log",
      async () => {
        const { stdout } = await execFile(
          "xcrun",
          [
            "simctl",
            "spawn",
            options.udid,
            "log",
            "show",
            "--last",
            "5m",
            "--style",
            "compact",
            "--predicate",
            `process == "${options.processName}"`,
          ],
          { maxBuffer: 64 * 1024 * 1024 },
        );
        await NodeFSP.writeFile(`${prefix}.log`, stdout);
      },
    ],
  ];
  for (const [name, run] of steps) {
    await run().catch((error: unknown) => {
      console.warn(`Showcase failure ${name} not captured: ${String(error)}`);
    });
  }
  console.warn(`Showcase scene '${options.scene}' diagnostics: ${prefix}.{png,log}`);
}
