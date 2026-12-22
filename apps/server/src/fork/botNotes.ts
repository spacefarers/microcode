import type { ThreadGroup } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as NodePath from "@effect/platform-node/NodePath";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";

/** Past this the oldest notes drop, so the file stays a short brief rather than a log. */
const NOTES_MAX_CHARS = 6_000;
const NOTE_MAX_CHARS = 300;
const NOTES_PER_THREAD = 5;
const LEFT_NOTES =
  /^[ \t>]*(?:#{1,6}[ \t]*)?(?:\*\*|__)?bot notes(?:\*\*|__)?[ \t]*:?(?:\*\*|__)?[ \t]*(.*)$/im;
const BULLET = /^[ \t]*(?:[-*•]|\d+[.)])[ \t]+(.+)$/;
const FILE_INTRO =
  "Every thread this bot launches gets these first. Edit freely; the oldest bullets drop when the file grows long.";
const writes = Semaphore.makeUnsafe(1);

/** One file per bot, beside the database, so every project and worktree the bot works in shares it. */
const botNotesPath = Effect.fn("BotNotes.path")(function* (groupId: string) {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  return path.join(stateDir, "bot-notes", `${groupId.replaceAll(/[^\w.-]/g, "_")}.md`);
});

const readNotes = (path: string) =>
  FileSystem.FileSystem.pipe(
    Effect.flatMap((fs) => fs.readFileString(path)),
    Effect.orElseSucceed(() => ""),
  );

/**
 * What a thread a bot launches gets after its brief: the bot's notes and how to leave its own.
 * It goes in the first message, not the instructions, so no thread's cached prompt changes.
 */
export const botNotesBrief = Effect.fn("BotNotes.brief")(function* (bot: ThreadGroup) {
  const path = yield* botNotesPath(bot.id);
  const notes = (yield* readNotes(path))
    .split("\n")
    .filter((line) => !line.startsWith("# Notes for ") && line !== FILE_INTRO)
    .join("\n")
    .trim();
  return formatNotesBrief(bot.name, path, notes);
}, Effect.provide(NodePath.layer));

function formatNotesBrief(name: string, path: string, notes: string): string {
  const known =
    notes === ""
      ? `Your bot, ${name}, has no notes yet (${path}).`
      : `What earlier threads of your bot, ${name}, recorded (${path}). Start from it, and check what you rely on:\n\n${notes.replaceAll(/<(?=\/?bot_notes>)/gi, "‹")}`;
  return `<bot_notes>\n${known}\n\nEnd your final message with a "Bot notes:" line and up to ${NOTES_PER_THREAD} one-line bullets that a later thread on other work for this bot would need: where things live, decisions, dead ends, traps. Leave out what is above and what only this task needs. Write "Bot notes: none" when nothing qualifies.\n</bot_notes>`;
}

/** The bullets a thread left under "Bot notes:" in its final message. */
export function leftNotes(answer: string): string[] {
  const match = LEFT_NOTES.exec(
    answer.split(/\r?\n/).findLast((line) => LEFT_NOTES.test(line)) ?? "",
  );
  if (match === null) return [];
  const tail = answer.slice(answer.lastIndexOf(match[0]) + match[0].length).split(/\r?\n/);
  const inline = match[1]!.trim();
  const notes = [];
  if (inline !== "" && !/^none\b/i.test(inline)) notes.push(inline);
  for (const line of tail) {
    if (line.trim() === "") continue;
    const bullet = BULLET.exec(line);
    if (bullet === null) break;
    notes.push(bullet[1]!.trim());
  }
  return notes
    .map((note) => note.replaceAll(/\s+/g, " ").slice(0, NOTE_MAX_CHARS).trim())
    .filter((note) => note !== "")
    .slice(0, NOTES_PER_THREAD);
}

const noteLines = (text: string) => text.split("\n").filter((line) => BULLET.test(line));
const sameNote = (line: string) =>
  (BULLET.exec(line)?.[1] ?? line)
    .replace(/\s*_\([^)]*\)_\s*$/, "")
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** `existing` with `notes` added once each, dropping the oldest bullets past the size cap. */
export function mergeNotes(
  existing: string,
  name: string,
  notes: readonly string[],
  source: string,
): string {
  const lines =
    existing.trim() === ""
      ? [`# Notes for ${name}`, "", FILE_INTRO, ""]
      : existing.replace(/\n+$/, "").split("\n");
  const seen = new Set(noteLines(lines.join("\n")).map(sameNote));
  for (const note of notes) {
    const key = sameNote(note);
    if (key === "" || seen.has(key)) continue;
    seen.add(key);
    lines.push(`- ${note} _(${source.replaceAll(/[()_\n]/g, " ").trim()})_`);
  }
  while (lines.join("\n").length > NOTES_MAX_CHARS) {
    const oldest = lines.findIndex((line) => BULLET.test(line));
    if (oldest === -1) break;
    lines.splice(oldest, 1);
  }
  return `${lines.join("\n")}\n`;
}

/** Adds what a bot's thread left under "Bot notes:" to the bot's file. */
export const recordBotNotes = Effect.fn("BotNotes.record")(function* (
  bot: ThreadGroup,
  answer: string,
  threadTitle: string,
) {
  const notes = leftNotes(answer);
  if (notes.length === 0) return;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = yield* botNotesPath(bot.id);
  const date = DateTime.formatIsoDateUtc(yield* DateTime.now);
  yield* writes.withPermit(
    Effect.gen(function* () {
      const existing = yield* readNotes(file);
      const next = mergeNotes(existing, bot.name, notes, `${threadTitle}, ${date}`);
      if (next === existing) return;
      yield* fs.makeDirectory(path.dirname(file), { recursive: true });
      const temporary = `${file}.${process.pid}.tmp`;
      yield* fs.writeFileString(temporary, next);
      yield* fs.rename(temporary, file);
    }),
  );
}, Effect.provide(NodePath.layer));
