import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

const ERROR_TAIL_CHARS = 2_000;
const STOP_WITHIN = "3 seconds";
const READ_WITHIN = "1 second";

/**
 * Ends the script's whole process group when this server is gone, however it went: the wrapper sees
 * that as the end of the pipe it was given. While the server is up, it ends the group itself.
 * `cat` cannot read the wrapper's own input in the background, hence the third one.
 */
const WRAPPER = `exec 3<&0 </dev/null
"$@" 3<&- &
script=$!
{ cat <&3; trap '' TERM; kill -s TERM 0; sleep 3; kill -s KILL 0; } >/dev/null 2>&1 &
exec 3<&-
wait "$script"`;

/** What a script's first line asks to be run by, with its arguments; sh when it names nothing. */
export function interpreterOf(script: string, windows: boolean): readonly string[] {
  const named = /^#!\s*(.+)/.exec(script)?.[1]?.trim().split(/\s+/);
  if (named === undefined) return windows ? ["powershell", "-NoProfile", "-File"] : ["/bin/sh"];
  const [program = "", ...rest] = named;
  // `env` only finds the program, which starting it by name does too.
  return /(?:^|\/)env$/.test(program) ? rest.filter((part) => part !== "-S") : named;
}

/** Cuts text that arrives in pieces into lines, leaving out any longer than `most` bytes. */
export function lineReader(most: number) {
  let rest = "";
  let skipping = false;
  return (text: string): { readonly lines: readonly string[]; readonly tooLong: number } => {
    const parts = (rest + text).split("\n");
    rest = parts.pop() ?? "";
    let tooLong = 0;
    const lines = parts.filter((line, index) => {
      const cut = index === 0 && skipping;
      if (!cut && Buffer.byteLength(line) <= most) return true;
      if (!cut) tooLong += 1;
      return false;
    });
    if (parts.length > 0) skipping = false;
    if (Buffer.byteLength(rest) > most) {
      if (!skipping) tooLong += 1;
      skipping = true;
      rest = "";
    }
    return { lines: lines.map((line) => line.replace(/\r$/, "")), tooLong };
  };
}

export interface FeedRun {
  readonly script: string;
  /** Where the script is put while it runs; only this user may read it. */
  readonly file: string;
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly onText: (text: string) => Effect.Effect<void>;
}

/**
 * Runs a feed's script until it ends or the fiber is interrupted, ends whatever it started, and
 * answers why it ended. It has no terminal, so nothing it runs can stop to ask for a password.
 */
export const runFeedProcess = Effect.fn("FeedProcess.run")(function* (run: FeedRun) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const windows = yield* HostProcess.isWindows;
  yield* fs.makeDirectory(path.dirname(run.file), { recursive: true });
  yield* Effect.acquireRelease(fs.writeFileString(run.file, run.script, { mode: 0o600 }), () =>
    fs.remove(run.file, { force: true }).pipe(Effect.ignore),
  );
  const command = [...interpreterOf(run.script, windows), run.file];
  const [program = "", ...args] = windows
    ? command
    : ["/bin/sh", "-c", WRAPPER, "feed", ...command];
  const child = yield* spawner.spawn(
    ChildProcess.make(program, args, {
      cwd: run.cwd,
      env: run.env,
      extendEnv: true,
      stdin: windows ? "ignore" : Stream.never,
      stdout: "pipe",
      stderr: "pipe",
      forceKillAfter: STOP_WITHIN,
    }),
  );
  let errors = "";
  yield* child.stderr.pipe(
    Stream.decodeText(),
    Stream.runForEach((text) =>
      Effect.sync(() => {
        errors = (errors + text).slice(-ERROR_TAIL_CHARS);
      }),
    ),
    Effect.ignore,
    Effect.forkScoped,
  );
  const reading = yield* child.stdout.pipe(
    Stream.decodeText(),
    Stream.runForEach(run.onText),
    Effect.forkScoped,
  );
  const code = yield* child.exitCode;
  // What it said last is read, but something it left behind that holds the pipe is not waited for.
  yield* Fiber.join(reading).pipe(Effect.timeoutOption(READ_WITHIN));
  return { code: Number(code), errors: errors.trim() };
}, Effect.scoped);
