import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isBotThread } from "@t3tools/shared/fork/threadBots";
import { Atom } from "effect/reactivity";

type Threads = ReadonlyArray<EnvironmentThreadShell>;

/** The person's own threads, keeping the array while a bot's thread changes. */
export const threadsOutsideBotsAtom = (threads: Atom.Atom<Threads>) =>
  Atom.make((get): Threads => {
    const all = get(threads);
    return all.some(isBotThread) ? all.filter((thread) => !isBotThread(thread)) : all;
  }).pipe(
    Atom.withEquality<Threads>(
      (a, b) => a.length === b.length && a.every((thread, index) => thread === b[index]),
    ),
    Atom.withLabel("mobile:fork:threads-outside-bots"),
  );
