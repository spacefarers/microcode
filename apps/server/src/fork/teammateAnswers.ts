import {
  CommandId,
  MessageId,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import { BOT_MESSAGE_PREFIX, isSilent } from "@t3tools/shared/fork/botChat";
import { askedText, asksQuestion, plainLine } from "@t3tools/shared/fork/botHighlight";
import { current, isTeammatesThread } from "@t3tools/shared/fork/teammate";
import { botMain } from "@t3tools/shared/fork/threadBots";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import type * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import type { SubjectStore } from "./subjects.ts";

const LEAD_MAX = 160;

/** What an answer says first, in one line. */
const leadOf = (text: string) => {
  const words = plainLine(asksQuestion(text) ? askedText(text) : text, 600).replace(
    /^result:\s*/i,
    "",
  );
  return plainLine(words.split(/(?<=[.!?])\s/)[0] ?? words, LEAD_MAX);
};

/**
 * Passes what a thread of the teammate wrote on to the user as it is, under the message that asked
 * for it, and sees that its notes say something of it. The teammate is not woken: it reads of it
 * with its next turn. False when somebody has to look at how the turn ended.
 */
export const passOn = Effect.fn("Teammate.passOn")(function* (
  services: {
    readonly projections: ProjectionStore.ProjectionStoreV2Shape;
    readonly store: SubjectStore["Service"];
    readonly dispatch: Orchestrator.OrchestratorV2["Service"]["dispatch"];
  },
  thread: OrchestrationV2ThreadShell,
  run: OrchestrationV2Run,
  /** `goesOn`: it waits for something and is heard of again. */
  ended: { readonly text: string; readonly goesOn: boolean; readonly completed: boolean },
) {
  const { projections, store, dispatch } = services;
  if (!isTeammatesThread(thread.group)) return false;
  const bot = thread.group.id;
  const given = yield* store.handOffs(bot, thread.id);
  if (given.length === 0) return false;
  if (isSilent(ended.text)) return ended.goesOn;
  if (!ended.completed) return false;

  // The work this turn was for: a later one may wait in the queue already.
  const { messages } = yield* projections.getThreadRecords(thread.id, ["messages"], {
    messageIds: given.map(({ messageId }) => messageId),
  });
  const { runs } = yield* projections.getThreadRecords(thread.id, ["runs"]);
  const ordinals = new Map(runs.map(({ id, ordinal }) => [id, ordinal]));
  const work = given.find(({ messageId }) => {
    const runId = messages.find(({ id }) => id === messageId)?.runId;
    const ordinal = runId == null ? undefined : ordinals.get(runId);
    return ordinal !== undefined && ordinal <= run.ordinal;
  });
  if (work === undefined) return false;
  const { threads } = yield* projections.getShellSnapshot({ location: "active", groupId: bot });
  const main = botMain(
    threads.map(({ id, group, createdAt }) => ({
      id,
      group,
      createdAt: DateTime.formatIso(createdAt),
    })),
  );
  if (main === undefined || main.group?.launched === true) return false;

  const subjects = yield* store.read(bot);
  const about = current(subjects, work.about);
  const text = ended.text.trim();
  yield* dispatch({
    type: "bot-chat.record",
    // Named after the turn, so passing it on again after a restart changes nothing.
    commandId: CommandId.make(`server:teammate-answer:${run.id}`),
    threadId: main.id,
    messageId: MessageId.make(`${BOT_MESSAGE_PREFIX}answer:${run.id}`),
    change: {
      type: "post",
      role: "assistant",
      text,
      chat: {
        sent: true,
        ...(work.ask === null ? {} : { replyTo: work.ask }),
        ...(about === undefined ? {} : { about: about.id }),
        from: thread.id,
      },
    },
  });
  if (about === undefined) return true;
  const began = DateTime.formatIso(run.startedAt ?? run.requestedAt);
  const asks = asksQuestion(text);
  const isNoted = about.updatedAt >= began;
  const lead = leadOf(text);
  const latest = about.changes.at(-1);
  yield* store.change(bot, about.id, {
    isNews: about.retiredAt === undefined,
    ...(isNoted ? {} : { line: null, ...(asks ? {} : { state: lead }) }),
    ...(latest !== undefined && latest.at >= began
      ? {}
      : { changed: asks ? `Asked: ${lead}` : lead }),
  });
  return true;
});
