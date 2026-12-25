import type { OrchestrationV2ThreadShell, ThreadId } from "@t3tools/contracts";
import { plainLine } from "@t3tools/shared/fork/botHighlight";
import { isBotGroup } from "@t3tools/shared/fork/threadBots";
import { isTeammate } from "@t3tools/shared/fork/teammate";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { SubjectStore, type Subjects } from "./subjects.ts";
import { projectsOf, thingsOf } from "./teammateNote.ts";

// The teammate files the threads it starts. This files the ones the user starts, once each, with
// the model that names threads. The user moves one by telling the teammate.

const ASKED_MAX = 700;

function promptFor(subjects: Subjects, title: string, asked: string) {
  const ids: string[] = [];
  const line = (id: string, text: string) => `${ids.push(id)}. ${text}`;
  const index = projectsOf(subjects).flatMap((project) => [
    line(project.id, project.title),
    ...thingsOf(subjects, project.id).map((thing) =>
      line(thing.id, `${project.title}: ${thing.title}`),
    ),
  ]);
  return {
    ids,
    prompt: `Somebody keeps their work in projects, with the things they track in each:
${index.join("\n")}

They started this conversation with an assistant:
Title: ${plainLine(title, 200)}
First message: ${plainLine(asked, ASKED_MAX)}

Which line is it about? Answer with that number and nothing else: the number of a tracked thing when it is about that very thing, the number of the project when it clearly belongs to that project otherwise, and 0 when it is not clear or belongs to none.`,
  };
}

export const start = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const sql = yield* SqlClient.SqlClient;
  const store = yield* SubjectStore;
  const filing = yield* Semaphore.make(1);

  const isFilable = ({ group, lineage, archivedAt }: OrchestrationV2ThreadShell) =>
    archivedAt === null && !isBotGroup(group) && lineage.parentThreadId === null;

  const file = Effect.fn("ThreadFiler.file")(
    function* (threadId: ThreadId) {
      const shell = yield* projections.getThreadShell(threadId);
      if (shell === null || !isFilable(shell)) return;
      const { threads } = yield* projections.getShellSnapshot({ location: "active" });
      const teammate = threads.find(({ group }) => isTeammate(group));
      if (teammate === undefined) return;
      const bot = teammate.group!.id;
      if ((yield* store.filedThreads(bot)).has(threadId)) return;
      if ((yield* store.handOffs(bot, threadId)).length > 0) return;
      const [first] = yield* sql<{ readonly text: string; readonly by: string | null }>`
        SELECT json_extract(payload_json, '$.text') AS "text",
          json_extract(payload_json, '$.senderThreadId') AS "by"
        FROM orchestration_v2_projection_messages
        WHERE thread_id = ${threadId} AND role = 'user'
        ORDER BY created_at LIMIT 1
      `;
      // One that a thread of the teammate started is about what that one is about.
      if (first === undefined || (first.by !== null && shell.group?.id === bot)) return;
      const subjects = yield* store.read(bot);
      const { ids, prompt } = promptFor(subjects, shell.title, first.text);
      const project = yield* projects.get(shell.projectId);
      if (ids.length === 0 || Option.isNone(project)) return;
      const { settings } = resolveProjectSettings(
        yield* serverSettings.getSettings,
        shell.projectId,
      );
      const { transcription } = yield* textGeneration.generateTranscriptionPostProcessing({
        cwd: project.value.workspaceRoot,
        prompt,
        modelSelection: settings.textGenerationModelSelection,
      });
      const picked = /\d+/.exec(transcription)?.[0];
      if (picked === undefined) return;
      yield* store.fileThread(bot, threadId, ids[Number(picked) - 1] ?? null);
    },
    (effect, threadId) =>
      effect.pipe(
        filing.withPermits(1),
        // It stays among the user's own threads, where it runs in sight too.
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not file a thread under a project", { threadId, cause }),
        ),
      ),
  );

  yield* forkParked(
    Stream.runForEach(engine.streamDomainEvents, (event) =>
      event.type === "run.updated" && event.payload.status === "running"
        ? Effect.forkChild(file(event.threadId))
        : Effect.void,
    ).pipe(Effect.catchCause((cause) => Effect.logWarning("Thread filer failed", { cause }))),
  );
  yield* forkParked(
    projections.getShellSnapshot({ location: "active" }).pipe(
      Effect.flatMap(({ threads }) =>
        Effect.forEach(
          threads.filter(({ activeRunId }) => activeRunId !== null),
          ({ id }) => file(id),
          { discard: true },
        ),
      ),
      Effect.catchCause((cause) => Effect.logWarning("Could not file running threads", { cause })),
    ),
  );
});
