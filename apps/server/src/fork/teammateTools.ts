import {
  type BotChatFields,
  type ChatAttachment,
  CommandId,
  GitRefName,
  HandOffInput,
  HandOffResult,
  LookUpInput,
  LookUpResult,
  MessageId,
  OrchestratorMcpFailure,
  type OrchestrationV2ThreadLaunchWorkspaceStrategy,
  OrganizeInput,
  OrganizeResult,
  type ProjectId,
  ProviderInstanceId,
  type RunId,
  type Subject,
  TellUserInput,
  TellUserResult,
  ThreadId,
  UpdateNotesInput,
  UpdateNotesResult,
} from "@t3tools/contracts";
import { BOT_MESSAGE_PREFIX, isWrittenToBot, sentText } from "@t3tools/shared/fork/botChat";
import { current, isTeammate, isTeammatesThread } from "@t3tools/shared/fork/teammate";
import { launchedByBot, openBotQuestions } from "@t3tools/shared/fork/threadBots";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import { loadCaller, unavailable } from "../mcp/threadAccess.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as Project from "../project/ProjectService.ts";
import * as ScheduledTasks from "../scheduledTasks/ScheduledTaskService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { answerPlace } from "./botChatPlaces.ts";
import { handleOf, replyRoot } from "./botChatRecord.ts";
import { named, readsOf, recordChat, refuse } from "./botChatTools.ts";
import { changeQuestions, without } from "./botQuestions.ts";
import { cleanTitle, findSubject, likelySubject, SubjectStore } from "./subjects.ts";
import { briefFor } from "./teammateBrief.ts";
import { describe, indexOf, projectsOf, thingsOf, titleOf, when } from "./teammateNote.ts";
import { type Said, readSaid } from "./teammateView.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  SecureRandom.SecureRandom,
  SqlClient.SqlClient,
  SubjectStore,
];

const TellUserTool = Tool.make("tell_user", {
  description:
    "Say something to the user, under the message it answers. It is the only thing of yours they read: text you write outside it stays hidden. Work you give away with `hand_off` says so itself. A `question` stays open in front of them until you close it with `close_question`.",
  parameters: TellUserInput,
  success: TellUserResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Send a message")
  // Deferred, a bot would write plain text rather than look for it.
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.teammateOnly);

const HandOffTool = Tool.make("hand_off", {
  description:
    "Give work to a thread and tell the user so in one line. The thread gets the user's exact words and the project's notes from here, so you retell nothing. It goes to the thread that already worked on that thing, or to a new one. Its answer goes to the user as it writes it, and it keeps the notes: you hear of it with your next turn. One call for each thing that is asked.",
  parameters: HandOffInput,
  success: HandOffResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    ...dependencies,
    ThreadLaunch.ThreadLaunchService,
    Project.ProjectService,
    GitVcsDriver.GitVcsDriver,
  ],
})
  .annotate(Tool.Title, "Hand off work")
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.teammateOnly);

const LookUpTool = Tool.make("look_up", {
  description:
    "Read your notes: a project or a tracked thing with where it stands, its goals and decisions, what happened, its threads and what was last said about it. With `find`, search everything said. With nothing, your whole index.",
  parameters: LookUpInput,
  success: LookUpResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Look up notes")
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.teammateOnly);

const OrganizeTool = Tool.make("organize", {
  description:
    "Change what you keep: stop tracking something, rename, merge or move it, correct its state, or note a goal or decision for later threads. A title you do not have yet begins a new one.",
  parameters: OrganizeInput,
  success: OrganizeResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [...dependencies, ScheduledTasks.ScheduledTaskService],
})
  .annotate(Tool.Title, "Organize projects")
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.teammateOnly);

/** The teammate's alone, so no other thread's tool list changes. */
export const TeammateToolkit = Toolkit.make(TellUserTool, HandOffTool, LookUpTool, OrganizeTool);

const UpdateNotesTool = Tool.make("update_notes", {
  description:
    "Keep the notes of what you work on, which the user sees in their sidebar and on its page. Call it before your final message, and whenever something moved while you work or watch. Your final message still goes to the user as you write it.",
  parameters: UpdateNotesInput,
  success: UpdateNotesResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Update the notes")
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.teammatesThreadsOnly);

export const TeammatesThreadToolkit = Toolkit.make(UpdateNotesTool);

const loadTeammate = Effect.fnUntraced(function* () {
  const { caller, threads } = yield* loadCaller();
  if (caller === undefined || !isTeammate(caller.group))
    return yield* refuse("Only the teammate's own conversation has this tool.");
  const store = yield* SubjectStore;
  const bot = caller.group.id;
  const subjects = yield* store.read(bot).pipe(Effect.mapError(unavailable));
  return { caller, threads, threadId: caller.id, group: caller.group, bot, store, subjects };
});
type Loaded = Effect.Success<ReturnType<typeof loadTeammate>>;

/** Titles the teammate was told are close to one it has, so one it insists on is accepted. */
const refusedTitles = new Set<string>();

/** The subject a title names. One that is new begins, unless it would be mistaken for another. */
const subjectFor = Effect.fnUntraced(function* (
  { bot, store, subjects }: Loaded,
  title: string,
  project?: Subject,
  /** Talk about something no longer tracked, such as that it no longer is, does not bring it back. */
  revives = true,
) {
  const wanted = cleanTitle(title);
  if (wanted === "") return yield* refuse("The title is empty.");
  const known = findSubject(subjects, wanted, project?.id);
  if (known !== undefined) {
    if (known.retiredAt === undefined || !revives) return known;
    return (yield* store
      .change(bot, known.id, { retired: false })
      .pipe(Effect.mapError(unavailable)))!;
  }
  const likely = likelySubject(subjects, wanted, project?.id);
  const key = `${bot} ${project?.id ?? ""} ${wanted}`;
  if (likely !== undefined && !refusedTitles.has(key)) {
    refusedTitles.add(key);
    return yield* refuse(
      `Nothing was done. You have "${likely.title}"${project === undefined ? "" : ` in "${project.title}"`}. If you mean that, call again with exactly that title. If not, use a title that tells the two apart.`,
    );
  }
  refusedTitles.delete(key);
  return yield* store
    .create(bot, { title: wanted, ...(project === undefined ? {} : { projectId: project.id }) })
    .pipe(Effect.mapError(unavailable));
});

/** The message something goes under: the one named, if it is read now, or what the turn is about. */
const askFor = Effect.fnUntraced(function* (
  { threads, threadId }: Loaded,
  activeRunId: RunId | null,
  handle: string | undefined,
) {
  const reads = readsOf(threads);
  if (handle !== undefined)
    return yield* replyRoot(reads, threadId, yield* named(threads, threadId, handle)).pipe(
      Effect.mapError(unavailable),
    );
  return activeRunId === null
    ? undefined
    : yield* answerPlace(threads, threadId, activeRunId).pipe(Effect.mapError(unavailable));
});

const post = Effect.fnUntraced(function* (
  { threads, threadId }: Pick<Loaded, "threads" | "threadId">,
  text: string,
  chat: BotChatFields,
) {
  const random = yield* SecureRandom.SecureRandom;
  const messageId = MessageId.make(`${BOT_MESSAGE_PREFIX}${yield* random.uuidV4()}`);
  yield* recordChat(threads, threadId, messageId, {
    type: "post",
    role: "assistant",
    text,
    chat: { ...chat, sent: true },
  });
  return messageId;
});

const tellUser = Effect.fn("Teammate.tellUser")(function* (
  input: TellUserInput,
  activeRunId: RunId | null,
) {
  const loaded = yield* loadTeammate();
  const { bot, store, subjects, threads, threadId } = loaded;
  const text = sentText(input);
  if (text === "") return yield* refuse("`text` is empty.");
  const replyTo = yield* askFor(loaded, activeRunId, input.replyTo);
  if (activeRunId !== null) {
    const { turnItems } = yield* threads
      .getThreadRecords(threadId, ["turnItems"], {
        turnItemRunIds: [activeRunId],
        turnItemTypes: ["assistant_message"],
      })
      .pipe(Effect.mapError(unavailable));
    // A client that heard no answer calls again; the person must not read it twice.
    const same = turnItems.find(
      (item) =>
        item.type === "assistant_message" && item.text === text && item.chat?.replyTo === replyTo,
    );
    if (same?.type === "assistant_message") return { messageId: handleOf(same.messageId) };
  }
  const project = /^\W*none\W*$/i.test(input.project)
    ? undefined
    : yield* subjectFor(loaded, input.project, undefined, false);
  // Only work and what the user wants followed is tracked, so an answer begins no new thing.
  const found =
    project === undefined || input.thing === undefined
      ? undefined
      : findSubject(subjects, input.thing, project.id);
  const about = found ?? project;
  const messageId = yield* post(loaded, text, {
    ...(replyTo === undefined ? {} : { replyTo }),
    ...(about === undefined ? {} : { about: about.id }),
    ...(input.choices === undefined || input.choices.length === 0
      ? {}
      : { choices: input.choices }),
  });
  if (about !== undefined)
    yield* store
      .change(bot, about.id, {
        isNews: about.retiredAt === undefined,
        // What the sidebar says of it was from before it asked.
        ...(input.kind === "question" ? { line: null } : {}),
      })
      .pipe(Effect.mapError(unavailable));
  return {
    messageId: handleOf(messageId),
    ...(about === undefined
      ? {}
      : {
          filed: `${titleOf(yield* store.read(bot).pipe(Effect.mapError(unavailable)), about.id)}${input.thing !== undefined && found === undefined ? ` (you track no "${input.thing}" there)` : ""}`,
        }),
  };
});

/** The code project a hand-off names, or the one the project's latest thread worked in. */
const folderFor = Effect.fnUntraced(function* (
  { subjects, threads, caller }: Loaded,
  project: Subject,
  { folder: wanted, worktree }: Pick<HandOffInput, "folder" | "worktree">,
) {
  const service = yield* Project.ProjectService;
  const shells = yield* service.listShells().pipe(Effect.mapError(unavailable));
  const titles = shells
    .slice(0, 30)
    .map(({ title }) => `"${title}"`)
    .join(", ");
  if (wanted !== undefined && wanted.trim() !== "") {
    const name = wanted.trim().toLowerCase();
    const found =
      shells.find(({ id }) => id === wanted.trim()) ??
      shells.find(({ title }) => title.toLowerCase() === name) ??
      shells.find(
        ({ workspaceRoot }) =>
          workspaceRoot === wanted.trim() || workspaceRoot.toLowerCase().endsWith(`/${name}`),
      );
    if (found !== undefined) return found.id;
    return yield* refuse(
      `Nothing was handed off. There is no code project "${wanted}". You have: ${titles}. Name the nearest.`,
    );
  }
  // A guess would put a branch in the wrong repository.
  const latest =
    worktree === true && shells.length > 1
      ? []
      : [...thingsOf(subjects, project.id), project]
          .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .flatMap((subject) => subject.threads.slice(-1));
  for (const id of latest) {
    const shell = yield* threads.getThreadShell(id).pipe(Effect.mapError(unavailable));
    if (shell !== null) return shell.projectId;
  }
  if (shells.length > 1)
    return yield* refuse(
      `Nothing was handed off. Say in \`folder\` which code project to work in, or the nearest: ${titles}.`,
    );
  return caller.projectId;
});

const ownCheckout = Effect.fnUntraced(function* (
  projectId: ProjectId,
): Effect.fn.Return<
  OrchestrationV2ThreadLaunchWorkspaceStrategy,
  OrchestratorMcpFailure,
  GitVcsDriver.GitVcsDriver | Project.ProjectService
> {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const project = yield* (yield* Project.ProjectService)
    .getById(projectId)
    .pipe(Effect.mapError(unavailable), Effect.map(Option.getOrUndefined));
  const cwd = project?.workspaceRoot;
  const base =
    cwd === undefined
      ? null
      : yield* git.resolvePrimaryRemoteName(cwd).pipe(
          Effect.flatMap((remote) =>
            git
              .resolveDefaultBranchName(cwd, remote)
              .pipe(Effect.map((branch) => (branch === null ? null : `${remote}/${branch}`))),
          ),
          Effect.orElseSucceed(() => null),
        );
  return base === null
    ? { type: "worktree", baseRef: GitRefName.make("HEAD") }
    : { type: "worktree", baseRef: GitRefName.make(base), startFromOrigin: true };
});

const handOff = Effect.fn("Teammate.handOff")(function* (
  input: HandOffInput,
  activeRunId: RunId | null,
) {
  const loaded = yield* loadTeammate();
  const { bot, caller, group, store, threads, threadId } = loaded;
  const random = yield* SecureRandom.SecureRandom;
  const asks: MessageId[] = [
    ...(yield* Effect.forEach(input.messages ?? [], (handle) => named(threads, threadId, handle))),
  ];
  if (asks.length === 0) {
    const { turnItems } =
      activeRunId === null
        ? { turnItems: [] }
        : yield* threads
            .getThreadRecords(threadId, ["turnItems"], {
              turnItemRunIds: [activeRunId],
              turnItemTypes: ["user_message"],
            })
            .pipe(Effect.mapError(unavailable));
    const newest = turnItems.toSorted((a, b) => a.ordinal - b.ordinal).findLast(isWrittenToBot);
    if (newest?.type === "user_message") asks.push(newest.messageId);
    else {
      const place = yield* askFor(loaded, activeRunId, undefined);
      if (place !== undefined) asks.push(place);
    }
  }
  const { messages } = yield* threads
    .getThreadRecords(threadId, ["messages"], { messageIds: asks })
    .pipe(Effect.mapError(unavailable));
  const written = asks.flatMap((id) => messages.filter((message) => message.id === id));
  const words = written.map(({ text, chat }) => chat?.shown ?? text).filter((text) => text !== "");
  if (words.length === 0 && input.context === undefined)
    return yield* refuse("There is no message to hand off. Name it with `messages`.");
  const attachments: readonly ChatAttachment[] = written.flatMap((message) => message.attachments);

  const project = yield* subjectFor(loaded, input.project);
  const thing = yield* subjectFor(
    { ...loaded, subjects: yield* store.read(bot).pipe(Effect.mapError(unavailable)) },
    input.thing,
    project,
  );
  const subjects = yield* store.read(bot).pipe(Effect.mapError(unavailable));

  let target: ThreadId | undefined;
  if (input.newThread !== true && input.model === undefined)
    for (const id of thing.threads.toReversed()) {
      const shell = yield* threads.getThreadShell(id).pipe(Effect.mapError(unavailable));
      if (shell !== null && shell.archivedAt === null && shell.group?.id === bot) {
        target = id;
        break;
      }
    }

  const said = yield* readSaid(yield* SqlClient.SqlClient, threadId).pipe(
    Effect.mapError(unavailable),
  );
  const isAbout = (messageId: string) => {
    const about = said.find(({ id }) => id === messageId)?.about;
    return about !== undefined && current(subjects, about)?.id === thing.id;
  };
  const answered = openBotQuestions({ group }).filter(
    ({ card, messageId }) => card === undefined && isAbout(messageId),
  );
  const text = [
    ...words,
    briefFor({
      subjects,
      project,
      thing,
      teammate: group.name,
      standing: group.instructions,
      part: input.part.trim(),
      context: input.context,
      goesOn: target !== undefined,
      asked: target === undefined ? [] : answered.map((question) => question.text),
    }),
  ].join("\n\n");

  const messageId = MessageId.make(`message:hand-off:${yield* random.uuidV4()}`);
  const commandId = CommandId.make(`server:hand-off:${messageId}`);
  const isNew = target === undefined;
  const at = DateTime.formatIso(yield* DateTime.now);
  if (target === undefined) {
    const projectId = yield* folderFor({ ...loaded, subjects }, project, input);
    const workspaceStrategy =
      input.worktree === true ? yield* ownCheckout(projectId) : ({ type: "root" } as const);
    const launches = yield* ThreadLaunch.ThreadLaunchService;
    const refused = (error: { readonly message: string }) =>
      refuse(`Nothing was handed off. ${error.message}`);
    yield* launches
      .checkWorktreeBase({ projectId, workspaceStrategy })
      .pipe(Effect.mapError(refused));
    target = ThreadId.make(`thread:hand-off:${yield* random.uuidV4()}`);
    yield* launches
      .launch({
        commandId,
        threadId: target,
        projectId,
        title: thing.title,
        // A second thread on one thing is told from the first by its name.
        ...(thing.threads.length === 0 ? { titleRenamed: true } : { generateTitle: true }),
        modelSelection:
          input.model === undefined
            ? caller.modelSelection
            : {
                instanceId: ProviderInstanceId.make(input.model.instanceId),
                model: input.model.model,
              },
        runtimeMode: caller.runtimeMode,
        interactionMode: "default",
        ...(caller.toolOverrides === undefined ? {} : { toolOverrides: caller.toolOverrides }),
        group: launchedByBot(group),
        workspaceStrategy,
        initialMessage: { messageId, senderThreadId: threadId, text, attachments },
        createdBy: "agent",
        creationSource: "mcp",
      })
      .pipe(Effect.mapError(refused));
  } else {
    const shell = yield* threads.getThreadShell(target).pipe(Effect.mapError(unavailable));
    yield* threads
      .sendToThread({
        projectId: shell!.projectId,
        threadId: target,
        commandId,
        messageId,
        senderThreadId: threadId,
        text,
        attachments: [...attachments],
        mode: "auto",
        createdBy: "agent",
        creationSource: "mcp",
      })
      .pipe(Effect.mapError(({ message }) => refuse(`Nothing was handed off. ${message}`)));
  }
  const ask =
    asks[0] === undefined
      ? undefined
      : yield* replyRoot(readsOf(threads), threadId, asks.at(-1)!).pipe(
          Effect.mapError(unavailable),
        );
  yield* store
    .handOff(bot, { threadId: target, messageId, ask: ask ?? null, about: thing.id, at })
    .pipe(Effect.mapError(unavailable));
  yield* store
    .change(bot, thing.id, { thread: target, line: null })
    .pipe(Effect.mapError(unavailable));
  // Whoever asked them has the user's words now, and asks again what those leave open.
  if (answered.length > 0) {
    const closed = new Set(answered.map((question) => question.at));
    yield* changeQuestions(threads, threadId, (open) =>
      without(open, (question) => closed.has(question.at)),
    ).pipe(Effect.mapError(unavailable));
  }
  yield* post(loaded, input.say.trim(), {
    // It answers nothing yet, so it is no news.
    read: true,
    ...(ask === undefined ? {} : { replyTo: ask }),
    about: thing.id,
  });
  return {
    threadId: target,
    thread: isNew ? ("new" as const) : ("same" as const),
    filed: titleOf(subjects, thing.id) ?? thing.title,
    next: "The user has your line, and gets the answer from the thread. Do not tell them of it again. Go on with anything else they asked for, or end your turn.",
  };
});

const TALK_READ = 700;
const quoted = (one: Said) =>
  `- ${when(one.at)}, ${one.role === "user" ? "the user" : one.from === undefined ? "you" : "its thread"} (${handleOf(one.id)}): ${one.text.replaceAll(/\s+/g, " ").trim()}`;

const lookUp = Effect.fn("Teammate.lookUp")(function* (input: LookUpInput) {
  const { subjects, threads, threadId } = yield* loadTeammate();
  const said = yield* readSaid(yield* SqlClient.SqlClient, threadId, TALK_READ).pipe(
    Effect.mapError(unavailable),
  );
  const project = input.project === undefined ? undefined : findSubject(subjects, input.project);
  const thing =
    input.thing === undefined
      ? undefined
      : project === undefined
        ? projectsOf(subjects)
            .map(({ id }) => findSubject(subjects, input.thing!, id))
            .find((found) => found !== undefined)
        : findSubject(subjects, input.thing, project.id);
  const subject = thing ?? project;
  const parts: string[] = [];
  if ((input.project !== undefined || input.thing !== undefined) && subject === undefined)
    parts.push(`You keep nothing by that title. Your index:\n${indexOf(subjects) || "empty"}`);
  if (subject !== undefined) {
    parts.push(
      `${titleOf(subjects, subject.id)}${subject.retiredAt === undefined ? "" : " (no longer tracked)"}`,
      ...describe(subject, 12),
    );
    if (thing === undefined) {
      const things = thingsOf(subjects, subject.id);
      if (things.length > 0)
        parts.push(
          `Tracked:\n${things.map(({ title, state, line, updatedAt }) => `- ${title} (${when(updatedAt)}): ${state ?? line ?? "nothing noted yet"}`).join("\n")}`,
        );
    } else {
      const lines = [];
      for (const id of thing.threads.slice(-3)) {
        const shell = yield* threads.getThreadShell(id).pipe(Effect.mapError(unavailable));
        if (shell !== null) lines.push(`- ${id}: ${shell.title}, ${shell.status}`);
      }
      if (lines.length > 0) parts.push(`Its threads:\n${lines.join("\n")}`);
    }
    const scope = new Set(
      [...subjects.values()].flatMap(({ id }) => {
        const now = current(subjects, id);
        return now !== undefined && (now.id === subject.id || now.projectId === subject.id)
          ? [id]
          : [];
      }),
    );
    const answers = said.filter(({ about }) => about !== undefined && scope.has(about));
    const asks = new Set(answers.map(({ under }) => under));
    const talk = said
      .filter((one) => asks.has(one.id) || answers.includes(one))
      .toSorted((a, b) => a.at.localeCompare(b.at));
    if (talk.length > 0)
      parts.push(`Last said about it:\n${talk.slice(-8).map(quoted).join("\n")}`);
  }
  if (input.find !== undefined && input.find.trim() !== "") {
    const words = input.find.toLowerCase().split(/\s+/).filter(Boolean);
    const full = yield* readSaid(yield* SqlClient.SqlClient, threadId, 20_000).pipe(
      Effect.mapError(unavailable),
    );
    const hits = full
      .map((one) => {
        const lower = one.text.toLowerCase();
        return { one, count: words.filter((word) => lower.includes(word)).length };
      })
      .filter(({ count }) => count > 0)
      .toSorted((a, b) => b.count - a.count || b.one.at.localeCompare(a.one.at))
      .slice(0, 8);
    parts.push(
      hits.length === 0
        ? `Nothing said has the words "${input.find}".`
        : `Said with "${input.find}":\n${hits
            .map(({ one }) => {
              const at = one.text
                .toLowerCase()
                .indexOf(words.find((word) => one.text.toLowerCase().includes(word))!);
              const from = Math.max(0, at - 200);
              return quoted({ ...one, text: one.text.slice(from, from + 500) });
            })
            .join("\n")}`,
    );
  }
  if (parts.length === 0)
    parts.push(
      projectsOf(subjects)
        .map((one) =>
          [
            `${one.title}: ${one.state ?? "nothing noted yet"}`,
            ...thingsOf(subjects, one.id).map(
              ({ title, state, line, updatedAt }) =>
                `- ${title} (${when(updatedAt)}): ${line ?? state ?? "nothing noted yet"}`,
            ),
          ].join("\n"),
        )
        .join("\n\n") || "You keep no project yet.",
    );
  return { found: parts.join("\n\n") };
});

const organize = Effect.fn("Teammate.organize")(function* (input: OrganizeInput) {
  const loaded = yield* loadTeammate();
  const { bot, group, store, subjects, threads, threadId } = loaded;
  const change = (id: string, next: Parameters<typeof store.change>[2]) =>
    store.change(bot, id, next).pipe(Effect.mapError(unavailable));
  const onlyKnown = input.stopTracking === true || input.mergeInto !== undefined;
  const missing = (title: string) =>
    refuse(`You keep nothing called "${title}". Your index:\n${indexOf(subjects) || "empty"}`);
  const project = onlyKnown
    ? (findSubject(subjects, input.project) ?? (yield* missing(input.project)))
    : yield* subjectFor(loaded, input.project);
  const subject =
    input.thing === undefined
      ? project
      : onlyKnown
        ? (findSubject(subjects, input.thing, project.id) ?? (yield* missing(input.thing)))
        : yield* subjectFor(loaded, input.thing, project);
  const things = input.thing === undefined ? thingsOf(subjects, project.id) : [subject];
  const done: string[] = [];

  for (const handle of input.messages ?? []) {
    const messageId = yield* named(threads, threadId, handle);
    yield* recordChat(threads, threadId, messageId, { type: "file", about: subject.id });
    done.push(`filed ${handle}`);
  }
  if (input.threads !== undefined && input.threads.length > 0) {
    const { threads: active } = yield* threads
      .getShellSnapshot({ location: "active" })
      .pipe(Effect.mapError(unavailable));
    for (const name of input.threads) {
      const wanted = name.trim().toLowerCase();
      const thread =
        active.find(({ id }) => name.includes(id)) ??
        active.find(({ title }) => title.trim().toLowerCase() === wanted);
      if (thread === undefined) return yield* refuse(`There is no thread "${name}".`);
      yield* store.fileThread(bot, thread.id, subject.id).pipe(Effect.mapError(unavailable));
      done.push(`has the thread "${thread.title}"`);
    }
  }
  if (input.state !== undefined || input.line !== undefined || input.note || input.dropNote) {
    // A decision is for the whole project, as every thread in it starts from the project's notes.
    if (input.note !== undefined || input.dropNote !== undefined)
      yield* change(project.id, { note: input.note, dropNote: input.dropNote });
    if (input.state !== undefined || input.line !== undefined)
      yield* change(subject.id, { state: input.state, line: input.line });
    done.push("noted");
  }
  if (input.rename !== undefined) {
    yield* change(subject.id, { title: input.rename });
    done.push(`renamed to "${cleanTitle(input.rename)}"`);
  }
  if (input.moveTo !== undefined && input.thing !== undefined) {
    const to = yield* subjectFor(loaded, input.moveTo);
    yield* change(subject.id, { projectId: to.id });
    done.push(`moved to "${to.title}"`);
  }
  if (input.mergeInto !== undefined) {
    const into = findSubject(
      subjects,
      input.mergeInto,
      input.thing === undefined ? undefined : project.id,
    );
    if (into === undefined) return yield* missing(input.mergeInto);
    if (into.id === subject.id) return yield* refuse("That is the same one.");
    for (const thread of subject.threads) yield* change(into.id, { thread });
    for (const note of subject.notes) yield* change(into.id, { note });
    // Its things name it still, and follow it there.
    yield* change(subject.id, { mergedInto: into.id });
    done.push(`merged into "${into.title}"`);
  }
  if (input.stopTracking === true) {
    const tasks = yield* ScheduledTasks.ScheduledTaskService;
    const retired = new Set([subject.id, ...things.map(({ id }) => id)]);
    for (const id of retired) {
      yield* change(id, { retired: true, line: null });
      for (const thread of subjects.get(id)?.threads ?? []) {
        const shell = yield* threads.getThreadShell(thread).pipe(Effect.mapError(unavailable));
        if (shell !== null && tasks.armWake !== undefined)
          yield* tasks
            .armWake({
              thread: {
                id: shell.id,
                projectId: shell.projectId,
                modelSelection: shell.modelSelection,
                runtimeMode: shell.runtimeMode,
                interactionMode: shell.interactionMode,
              },
              wake: { stop: true },
            })
            .pipe(Effect.ignore);
      }
    }
    const said = yield* readSaid(yield* SqlClient.SqlClient, threadId).pipe(
      Effect.mapError(unavailable),
    );
    const closes = new Set(
      openBotQuestions({ group }).flatMap(({ at, messageId }) => {
        const about = said.find(({ id }) => id === messageId)?.about;
        const now = about === undefined ? undefined : current(subjects, about)?.id;
        return now !== undefined && retired.has(now) ? [at] : [];
      }),
    );
    if (closes.size > 0)
      yield* changeQuestions(threads, threadId, (open) =>
        without(open, ({ at }) => closes.has(at)),
      ).pipe(Effect.mapError(unavailable));
    done.push("no longer tracked");
  }
  if (done.length === 0) done.push("kept");
  return {
    done: `${titleOf(subjects, subject.id) ?? subject.title}: ${done.join(", ")}. Tell the user in a few words with \`tell_user\` if they asked for this and do not know yet.`,
  };
});

const updateNotes = Effect.fn("Teammate.updateNotes")(function* (input: UpdateNotesInput) {
  const { caller } = yield* loadCaller();
  const store = yield* SubjectStore;
  if (caller === undefined || !isTeammatesThread(caller.group))
    return yield* refuse("Only a thread a teammate gave work to keeps notes.");
  const bot = caller.group.id;
  const subjects = yield* store.read(bot).pipe(Effect.mapError(unavailable));
  const given = yield* store.handOffs(bot, caller.id).pipe(Effect.mapError(unavailable));
  const mine = given.flatMap(({ about }) => current(subjects, about) ?? []);
  const thing =
    (input.thing === undefined
      ? undefined
      : mine.find((one) => findSubject(subjects, input.thing!, one.projectId)?.id === one.id)) ??
    mine[0];
  if (thing === undefined) return yield* refuse("This thread has no work of a teammate yet.");
  const change = (id: string, next: Parameters<typeof store.change>[2]) =>
    store.change(bot, id, next).pipe(Effect.mapError(unavailable));
  if (input.state !== undefined || input.line !== undefined || input.changed !== undefined)
    yield* change(thing.id, {
      state: input.state,
      line: input.line,
      changed: input.changed,
      // It ends no silence the user asked for.
      isNews: input.changed !== undefined && thing.retiredAt === undefined,
    });
  const project = thing.projectId === undefined ? undefined : current(subjects, thing.projectId);
  if (project !== undefined && (input.note !== undefined || input.projectState !== undefined))
    yield* change(project.id, { note: input.note, state: input.projectState });
  return { filed: titleOf(subjects, thing.id) ?? thing.title };
});

export const layer = McpToolAccess.toLayer(TeammateToolkit, {
  tell_user: McpToolAccess.actsAsCaller(tellUser),
  hand_off: McpToolAccess.actsAsCaller(handOff),
  look_up: McpToolAccess.actsAsCaller(lookUp),
  organize: McpToolAccess.actsAsCaller(organize),
});

export const layerThreads = McpToolAccess.toLayer(TeammatesThreadToolkit, {
  update_notes: McpToolAccess.actsAsCaller(updateNotes),
});
