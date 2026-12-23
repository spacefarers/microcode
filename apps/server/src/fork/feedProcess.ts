import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

const ERROR_CHARS = 2_000;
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
{ cat <&3; trap '' TERM; kill -s TERM 0; n=0
while [ $n -lt 30 ] && kill -0 "$script"; do sleep 0.1; n=$((n+1)); done
kill -s KILL 0; } >/dev/null 2>&1 &
exec 3<&-
wait "$script"`;

/** What a script's first line asks to be run by, with its arguments; sh when it names nothing. */
export function interpreterOf(script: string): readonly string[] {
  const named = /^#!\s*(.+)/.exec(script)?.[1]?.trim().split(/\s+/);
  if (named === undefined) return ["/bin/sh"];
  const [program = "", ...rest] = named;
  // `env` only finds the program, which starting it by name does too.
  return /(?:^|\/)env$/.test(program) ? rest.filter((part) => part !== "-S") : named;
}

/** Node tells a script with imports by its file's name, and takes no other. */
const suffixOf = (script: string) =>
  /^#!.*\bnode\b/.test(script) && /^\s*import\b/m.test(script) ? ".mjs" : "";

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
  /** The newest of what it wrote as errors, in whole lines, whenever there is more. */
  readonly onErrors?: (errors: string) => void;
}

/**
 * Runs a feed's script until it ends or the fiber is interrupted, ends whatever it started, and
 * answers why it ended. It has no terminal, so nothing it runs can stop to ask for a password.
 */
export const runFeedProcess = Effect.fn("FeedProcess.run")(function* (run: FeedRun) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const file = `${run.file}${suffixOf(run.script)}`;
  yield* fs.makeDirectory(path.dirname(file), { recursive: true });
  yield* Effect.acquireRelease(fs.writeFileString(file, run.script, { mode: 0o600 }), () =>
    fs.remove(file, { force: true }).pipe(Effect.ignore),
  );
  const child = yield* spawner.spawn(
    ChildProcess.make("/bin/sh", ["-c", WRAPPER, "feed", ...interpreterOf(run.script), file], {
      cwd: run.cwd,
      env: run.env,
      extendEnv: true,
      stdin: Stream.never,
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
        errors += text;
        if (errors.length > ERROR_CHARS) {
          // From a whole line on, as half a secret would no longer be known as one.
          const tail = errors.slice(-ERROR_CHARS);
          const line = tail.indexOf("\n");
          errors = line === -1 ? "" : tail.slice(line + 1);
        }
        run.onErrors?.(errors.slice(0, errors.lastIndexOf("\n") + 1));
      }),
    ),
    Effect.ignore,
    Effect.forkScoped,
  );
  const reading = yield* child.stdout.pipe(
    Stream.decodeText(),
    Stream.runForEach(run.onText),
    // A last value without a line break after it is one too.
    Effect.andThen(run.onText("\n")),
    Effect.forkScoped,
  );
  const status = yield* child.exitStatus;
  // What it said last is read, but something it left behind that holds the pipe is not waited for.
  yield* Fiber.join(reading).pipe(Effect.timeoutOption(READ_WITHIN));
  // A script that cleans up with `kill 0` ends the wrapper too, which is no failure.
  const failure =
    status._tag === "Exited"
      ? status.code === 0
        ? null
        : `with code ${status.code}`
      : status.signal === "SIGTERM"
        ? null
        : `by ${status.signal}`;
  return { failure, errors: errors.trim() };
}, Effect.scoped);
