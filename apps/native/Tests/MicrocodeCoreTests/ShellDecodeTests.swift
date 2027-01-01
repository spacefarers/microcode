import Foundation
import Testing

@testable import MicrocodeCore

@Test func enrichmentSnapshotKeepsExistingThreads() {
  var shell = ShellDecoder.decodeSnapshot([
    "snapshotSequence": 4,
    "projects": [["id": "project-1", "title": "Repo", "workspaceRoot": "/tmp/repo"]],
    "threads": [["id": "thread-1", "projectId": "project-1", "title": "Chat", "createdAt": "2027-01-01T00:00:00.000Z"]],
    "archivedThreads": [],
  ])
  let enrichment = ShellDecoder.decodeSnapshot([
    "snapshotSequence": 4,
    "projects": [["id": "project-1", "title": "Repo", "workspaceRoot": "/tmp/repo"]],
    "threads": [],
    "archivedThreads": [],
  ])
  shell.applyProjectEnrichment(enrichment.projects)
  #expect(shell.threads.map(\.title) == ["Chat"])
  #expect(shell.projects.first?.title == "Repo")
}

@Test func threadShellKeepsBranchCreatedAtAndActivityTimestamp() {
  let decoded = ShellDecoder.decodeThread([
    "id": "thread-1",
    "projectId": "project-1",
    "title": "Chat",
    "branch": "michael/swift-visual-baseline",
    "createdAt": "2027-01-01T00:11:30.361Z",
    "updatedAt": "2027-01-01T00:13:07.663Z",
    "latestUserMessageAt": "2027-01-01T00:13:02.064Z",
  ])
  #expect(decoded?.branch == "michael/swift-visual-baseline")
  #expect(decoded?.createdAt == "2027-01-01T00:11:30.361Z")
  #expect(decoded?.activityTimestamp == "2027-01-01T00:13:02.064Z")
}

@Test func compactThreadRestoresDefaultsAndUnknownFieldsDoNotCrash() {
  var row: [String: Any] = [
    "id": "thread-1",
    "projectId": "project-1",
    "title": "Hello",
    "modelSelection": ["instanceId": "codex", "model": "gpt"],
    "createdAt": "2027-01-01T00:00:00.000Z",
    "futureField": "keep-me",
  ]
  CompactWire.expandThread(&row)
  #expect(row["status"] as? String == "idle")
  #expect(row["runtimeMode"] as? String == "full-access")
  #expect(row["providerInstanceId"] as? String == "codex")
  let decoded = ShellDecoder.decodeThread(row)
  #expect(decoded?.title == "Hello")
}

@Test func idTableExpandsRecordIds() {
  let snapshot: [String: Any] = [
    "kind": "snapshot",
    "ids": ["thread-1", "project-1"],
    "snapshot": [
      "snapshotSequence": 4,
      "projects": [["id": 1, "title": "Repo", "workspaceRoot": "/tmp/repo"]],
      "threads": [["id": 0, "projectId": 1, "title": "Chat", "createdAt": "2027-01-01T00:00:00.000Z"]],
    ],
  ]
  let expanded = CompactWire.expandShellStreamItem(snapshot) as? [String: Any]
  let shell = expanded?["snapshot"] as? [String: Any]
  let threads = shell?["threads"] as? [[String: Any]]
  #expect(threads?.first?["id"] as? String == "thread-1")
  #expect(threads?.first?["projectId"] as? String == "project-1")
}

@Test func sendCommandShape() {
  let command: [String: Any] = [
    "type": "message.dispatch",
    "commandId": "c",
    "threadId": "t",
    "messageId": "m",
    "text": "hi",
    "attachments": [Any](),
  ]
  #expect(command["type"] as? String == "message.dispatch")
}

@Test func transcriptDecodesVisibleTurnItems() {
  let projection: [String: Any] = [
    "thread": ["id": "t1", "title": "Visual baseline chat", "modelSelection": ["model": "Showcase"]],
    "messages": [],
    "visibleTurnItems": [
      ["item": ["id": "u1", "type": "user_message", "text": "Add clamp"]],
      ["item": ["id": "a1", "type": "assistant_message", "text": "Done", "streaming": false]],
      ["item": ["id": "c1", "type": "command_execution", "input": "vp test", "exitCode": 0]],
      ["item": ["id": "f1", "type": "file_change", "fileName": "sum.ml", "additions": 4, "deletions": 0]],
    ],
  ]
  let decoded = ThreadDecoder.decodeProjection(projection)
  #expect(decoded.rows.count == 4)
  #expect(decoded.rows[0].kind == "user_message")
  #expect(decoded.rows[2].title == "Test")
  #expect(decoded.rows[2].body == "execute")
  #expect(decoded.rows[3].title == "Edit")
  #expect(decoded.rows[3].body == "sum.ml")
  #expect(decoded.rows[3].detail == "+4 lines")
  #expect(decoded.modelLabel == "Showcase")
}

@Test func transcriptDecodesRicherToolAndTodoRows() {
  let decoded = ThreadDecoder.decodeProjection([
    "thread": ["id": "t1", "title": "Chat"],
    "visibleTurnItems": [
      ["item": ["id": "s1", "type": "file_search", "pattern": "refreshDiff", "results": [["fileName": "MicrocodeClient.swift"]]]],
      ["item": ["id": "s2", "type": "file_search", "results": [["fileName": "Models.swift"]]]],
      ["item": ["id": "d1", "type": "dynamic_tool", "toolName": "list_issues"]],
      ["item": ["id": "t1", "type": "todo_list", "steps": [
        ["id": "1", "text": "Fix decode", "status": "completed"],
        ["id": "2", "text": "Verify UI", "status": "pending"],
      ]]],
    ],
  ])
  #expect(decoded.rows[0].body == "refreshDiff")
  #expect(decoded.rows[0].detail == "1 file")
  #expect(decoded.rows[1].body == "Models.swift")
  #expect(decoded.rows[2].title == "Tool call")
  #expect(decoded.rows[2].body == "list_issues")
  #expect(decoded.rows[3].title == "To-do list")
  #expect(decoded.rows[3].detail == "1/2 done")
  #expect(decoded.rows[3].body.contains("- [x] Fix decode"))
}

@Test func transcriptDropsCheckpointRows() {
  let decoded = ThreadDecoder.decodeProjection([
    "thread": ["id": "t1", "title": "Chat"],
    "visibleTurnItems": [
      ["item": ["id": "u1", "type": "user_message", "text": "Hi"]],
      ["item": ["id": "c1", "type": "checkpoint"]],
    ],
  ])
  #expect(decoded.rows.map(\.kind) == ["user_message"])
}

@Test func transcriptFoldsWorkBeforeTheFinalAssistantMessage() {
  let rows = [
    TranscriptRow(id: "u", kind: "user_message", title: "You", body: "Add clamp", detail: "", streaming: false),
    TranscriptRow(id: "r", kind: "file_search", title: "Read", body: "read", detail: "1 file", streaming: false),
    TranscriptRow(id: "a", kind: "assistant_message", title: "Assistant", body: "Done", detail: "", streaming: false),
  ]
  let folded = TranscriptFold.split(rows: rows, workedForLabel: "Worked for 5.3s")
  #expect(folded.work.map(\.id) == ["r"])
  #expect(folded.trailing.map(\.id) == ["u", "a"])
  #expect(folded.workLabel == "Worked for 5.3s")
}

@Test func workedForUsesRunTimestamps() {
  let label = WorkedFor.label(from: [
    "thread": ["id": "t1", "title": "Chat"],
    "runs": [[
      "startedAt": "2027-01-01T00:00:00.000Z",
      "completedAt": "2027-01-01T00:00:05.300Z",
    ]],
    "visibleTurnItems": [
      ["item": ["id": "r", "type": "file_search"]],
    ],
  ])
  #expect(label == "Worked for 5.3s")
}

@Test func listDecodersReadPullRequestsAndIssues() {
  let prs = ListDecoder.pullRequests(from: [
    "entries": [["title": "Fix clamp", "number": 12, "repository": "acme/server", "author": "maya", "state": "open"]]
  ])
  #expect(prs.first?.number == 12)
  let issues = ListDecoder.issues(from: [
    "entries": [["id": "i1", "title": "Bug: clamp", "number": 9, "author": ["login": "azhow"]]]
  ])
  #expect(issues.first?.author == "azhow")
  #expect(issues.first?.number == 9)
  let contractIssues = ListDecoder.issues(from: [
    "entries": [
      [
        "tracker": "github",
        "scope": "acme/server",
        "key": "42",
        "displayKey": "#42",
        "title": "High-bitrate videos stall",
        "url": "https://github.com/acme/server/issues/42",
        "author": ["login": "maya"],
      ],
      [
        "tracker": "linear",
        "scope": "ENG",
        "key": "ENG-123",
        "displayKey": "ENG-123",
        "title": "Linear item",
      ],
    ]
  ])
  #expect(contractIssues.count == 2)
  #expect(contractIssues[0].number == 42)
  #expect(contractIssues[0].displayKey == "#42")
  #expect(contractIssues[0].id == "https://github.com/acme/server/issues/42")
  #expect(contractIssues[1].number == 123)
  #expect(contractIssues[1].displayKey == "ENG-123")
}

@Test func fileEntriesSortDirectoriesFirstAndStripCwd() {
  let entries = FileDecoder.entries(from: [
    "entries": [
      ["path": "tsconfig.json", "kind": "file"],
      ["path": "src", "kind": "directory"],
      ["path": "package.json", "kind": "file"],
    ]
  ])
  #expect(entries.map(\.name) == ["src", "package.json", "tsconfig.json"])
  #expect(FileDecoder.relativePath("/tmp/server/tsconfig.json", cwd: "/tmp/server") == "tsconfig.json")
  #expect(FileDecoder.relativePath("tsconfig.json", cwd: "/tmp/server") == "tsconfig.json")
}

@Test func filesListRootSendsEmptyDirectoryPathAndKeepsOnlyThatFolder() {
  let payload = FileDecoder.listEntriesPayload(cwd: "/tmp/server", directory: "")
  #expect(payload["cwd"] as? String == "/tmp/server")
  #expect(payload["directoryPath"] as? String == "")
  #expect(FileDecoder.isDirectChild("src", of: ""))
  #expect(FileDecoder.isDirectChild("tsconfig.json", of: ""))
  #expect(!FileDecoder.isDirectChild("src/auth", of: ""))
  #expect(FileDecoder.isDirectChild("src/auth", of: "src"))
  #expect(!FileDecoder.isDirectChild("src/auth/session.ts", of: "src"))
}

@Test func transcriptGroupsConsecutiveTools() {
  let rows = [
    TranscriptRow(id: "a", kind: "assistant_message", title: "Assistant", body: "Done", detail: "", streaming: false),
    TranscriptRow(id: "r", kind: "file_search", title: "Read", body: "read", detail: "1 file", streaming: false),
    TranscriptRow(id: "e", kind: "file_change", title: "Edit", body: "edit", detail: "+4 lines", streaming: false),
    TranscriptRow(id: "t", kind: "command_execution", title: "Test", body: "execute", detail: "12 passed", streaming: false),
  ]
  let runs = TranscriptGrouping.toolRuns(in: rows)
  #expect(runs.count == 1)
  #expect(runs[0].map(\.id) == ["r", "e", "t"])
}

@Test func inspectorKeepsSideChat() {
  #expect(InspectorNavigation.agentsOpenPlan(sideChatOpen: true) == "overlay")
  #expect(InspectorNavigation.agentsOpenPlan(sideChatOpen: false) == "pane")
  #expect(InspectorNavigation.filesOrGitKeepsSideChat(sideChatOpen: true))
  #expect(InspectorNavigation.filePreviewKeepsSideChat(sideChatOpen: true))
  #expect(InspectorNavigation.fileOpensInInspector(inspectorFits: true, routeIsThread: true))
  #expect(InspectorNavigation.splitColumnPlan(sideChatOpen: false, inspectorOpen: false) == "all")
  #expect(InspectorNavigation.splitColumnPlan(sideChatOpen: true, inspectorOpen: false) == "chats")
  #expect(InspectorNavigation.splitColumnPlan(sideChatOpen: true, inspectorOpen: true) == "chatsAndTool")
}

@Test func threadShellDecodesLinkedPullRequests() {
  let decoded = ShellDecoder.decodeThread([
    "id": "thread-1",
    "projectId": "project-1",
    "title": "Chat",
    "createdAt": "2027-01-01T00:00:00.000Z",
    "pullRequests": [[
      "host": "github.com",
      "repository": "acme/server",
      "number": 42,
      "url": "https://github.com/acme/server/pull/42",
      "source": "agent",
      "linkedAt": "2027-01-01T00:00:00.000Z",
      "snapshot": ["title": "Fix clamp", "state": "open"],
    ]],
  ])
  #expect(decoded?.linkedPullRequests.first?.number == 42)
  #expect(decoded?.linkedPullRequests.first?.title == "Fix clamp")
}

@Test func compactSideChatLineageKeepsSideChatFlag() {
  var row: [String: Any] = [
    "id": "side-1",
    "projectId": "project-1",
    "title": "Side chat",
    "createdAt": "2027-01-01T00:00:00.000Z",
    "lineage": ["parentThreadId": "thread-1", "relationshipToParent": "fork", "sideChat": true],
  ]
  CompactWire.expandThread(&row)
  let decoded = ShellDecoder.decodeThread(row)
  #expect(decoded?.sideChat == true)
  #expect(decoded?.parentThreadId == "thread-1")
}

@Test func sideChatThreadDecodesLineageAndLatestUserMessage() {
  let decoded = ShellDecoder.decodeThread([
    "id": "side-1",
    "projectId": "project-1",
    "title": "Side chat",
    "createdAt": "2027-01-01T00:00:00.000Z",
    "latestUserMessageAt": "2027-01-01T00:01:00.000Z",
    "lineage": [
      "parentThreadId": "thread-1",
      "relationshipToParent": "fork",
      "sideChat": true,
    ],
  ])
  #expect(decoded?.sideChat == true)
  #expect(decoded?.parentThreadId == "thread-1")
  #expect(decoded?.latestUserMessageAt == "2027-01-01T00:01:00.000Z")
  #expect(SideChatCommands.canAddToChat(sideChat: decoded))
}

@Test func sideChatForkAndDeletePayloadsMatchShippingCommands() {
  let fork = SideChatCommands.forkPayload(
    commandId: "c1",
    sourceThreadId: "parent",
    targetThreadId: "side",
    creationSource: "web"
  )
  #expect(fork["type"] as? String == "thread.fork")
  #expect(fork["sideChat"] as? Bool == true)
  #expect(fork["title"] as? String == "Side chat")
  #expect((fork["sourcePoint"] as? [String: String])?["type"] == "latest_stable")
  let unused = SideChatCommands.deletePayload(commandId: "c2", threadId: "side", onlyIfUnused: true)
  #expect(unused["type"] as? String == "thread.delete")
  #expect(unused["onlyIfUnused"] as? Bool == true)
  #expect(SideChatCommands.addToChatDraft(existing: "", title: "Side chat", threadId: "side").contains("t3-context://v1/thread/"))
}

@Test func gitStatusAndDiffPreviewDecode() {
  let status = GitStatusSnapshot.decode([
    "isRepo": true,
    "refName": "michael/swift-visual-baseline",
    "hasWorkingTreeChanges": false,
    "workingTree": ["files": [], "insertions": 0, "deletions": 0],
    "branchChanges": ["baseRef": "origin/main", "insertions": 0, "deletions": 0],
  ])
  #expect(status.isRepo)
  #expect(status.baseRef == "origin/main")
  #expect(status.branchInsertions == 0)
  #expect(status.branchDeletions == 0)
  let preview = DiffDecoder.preview(from: [
    "cwd": "/tmp/server",
    "sources": [[
      "id": "branch",
      "kind": "branch-range",
      "title": "Changes",
      "baseRef": "origin/main",
      "headRef": "HEAD",
      "diff": "",
      "diffHash": "empty",
      "truncated": false,
    ]],
  ], preferredKind: "branch-range")
  #expect(preview.isEmpty)
  #expect(SurfaceCopy.diffEmpty == "No net changes in this selection.")
}

@Test func unifiedDiffParsesStackedAndSplitLines() {
  let diff = """
  diff --git a/sum.ml b/sum.ml
  --- a/sum.ml
  +++ b/sum.ml
  @@ -1,2 +1,3 @@
   let rec sum = function
  -  | [] -> 0
  +  | [] -> 0
  +  | x :: xs -> x + sum xs
  """
  let files = DiffDecoder.parseUnifiedDiff(diff)
  #expect(files.count == 1)
  #expect(files[0].path == "sum.ml")
  #expect(files[0].previousPath == nil)
  #expect(files[0].additions == 2)
  #expect(files[0].deletions == 1)
  #expect(files[0].hunks[0].lines.contains(where: { $0.kind == .addition && $0.text.contains("xs") }))
}

@Test func unifiedDiffOnlySetsPreviousPathForActualRenames() {
  let pureRename = """
  diff --git a/old.swift b/new.swift
  similarity index 100%
  rename from old.swift
  rename to new.swift
  """
  let renamed = DiffDecoder.parseUnifiedDiff(pureRename)
  #expect(renamed.count == 1)
  #expect(renamed[0].path == "new.swift")
  #expect(renamed[0].previousPath == "old.swift")

  let added = """
  diff --git a/added.swift b/added.swift
  --- /dev/null
  +++ b/added.swift
  @@ -0,0 +1,1 @@
  +let x = 1
  """
  let addedFiles = DiffDecoder.parseUnifiedDiff(added)
  #expect(addedFiles.count == 1)
  #expect(addedFiles[0].path == "added.swift")
  #expect(addedFiles[0].previousPath == nil)

  let deleted = """
  diff --git a/gone.swift b/gone.swift
  --- a/gone.swift
  +++ /dev/null
  @@ -1,1 +0,0 @@
  -let x = 1
  """
  let deletedFiles = DiffDecoder.parseUnifiedDiff(deleted)
  #expect(deletedFiles.count == 1)
  #expect(deletedFiles[0].path == "gone.swift")
  #expect(deletedFiles[0].previousPath == nil)
}

@Test func surfaceEmptyCopyMatchesShippingHints() {
  #expect(SurfaceCopy.browserUnavailable == "Only available in the desktop app.")
  #expect(SurfaceCopy.needsProject == "Available when a project is open.")
  #expect(SurfaceCopy.needsGit == "Available for Git repositories.")
  #expect(SurfaceCopy.pullRequestEmpty == "No pull request on this branch yet.")
  #expect(SurfaceCopy.linkedEmpty == "No linked items available.")
  #expect(SurfaceCopy.deviceNeedsThread == "Available from a thread.")
  #expect(SurfaceCopy.subagentsTabEmpty == "No subagents in this thread yet.")
  #expect(SurfaceCopy.sideChatUnavailable == "Available after the first message.")
  #expect(SurfaceCopy.terminalEmpty == "No terminal sessions for this thread yet.")
}

@Test func compactThreadPreservesPendingRuntimeRequestAndDoesNotInjectNull() {
  var withoutRequest: [String: Any] = [
    "id": "thread-1",
    "projectId": "project-1",
    "title": "Hello",
    "createdAt": "2027-01-01T00:00:00.000Z",
  ]
  CompactWire.expandThread(&withoutRequest)
  #expect(withoutRequest["pendingRuntimeRequest"] == nil)

  let snapshot: [String: Any] = [
    "kind": "snapshot",
    "compactShell": true,
    "ids": ["req-42", "thread-1", "project-1"],
    "snapshot": [
      "snapshotSequence": 7,
      "projects": [["id": 2, "title": "Repo", "workspaceRoot": "/tmp/repo"]],
      "threads": [[
        "id": 1,
        "projectId": 2,
        "title": "Approval waiting",
        "createdAt": "2027-01-01T00:00:00.000Z",
        "pendingRuntimeRequest": [
          "id": 0,
          "kind": "command",
          "createdAt": "2027-01-01T00:01:00.000Z",
          "blocking": true,
          "userOnly": false,
        ],
      ]],
    ],
  ]
  let expanded = CompactWire.expandShellStreamItem(snapshot) as? [String: Any]
  let shell = ShellDecoder.decodeSnapshot(expanded?["snapshot"] as Any)
  #expect(shell.threads.first?.pendingRuntimeRequest?.id == "req-42")
  #expect(shell.threads.first?.pendingRuntimeRequest?.kind == "command")
  #expect(shell.threads.first?.pendingRuntimeRequest?.title == "Command approval")
  #expect(shell.threads.first?.pendingRuntimeRequest?.blocking == true)
}

@Test func pendingRuntimeRequestDecodesApprovalAndUserInputDetails() {
  let approval = PendingRuntimeRequest.decode([
    "id": "req-1",
    "kind": "file-change",
    "prompt": "Apply patch to Models.swift?",
    "path": "Sources/MicrocodeCore/Models.swift",
    "options": [
      ["decision": "accept", "label": "Allow once"],
      ["decision": "decline", "label": "Decline", "warning": "Cancels edit"],
    ],
  ])
  #expect(approval?.id == "req-1")
  #expect(approval?.summary == "Apply patch to Models.swift?")
  #expect(approval?.path == "Sources/MicrocodeCore/Models.swift")
  #expect(approval?.options.map(\.decision) == ["accept", "decline"])
  #expect(approval?.options.last?.warning == "Cancels edit")

  let userInputBase = PendingRuntimeRequest.decode([
    "id": "req-2",
    "kind": "user_input",
    "createdAt": "2027-01-01T00:02:00.000Z",
  ])
  let enriched = userInputBase?.enriched(fromTurnItem: [
    "type": "user_input_request",
    "requestId": "req-2",
    "questions": [[
      "id": "q1",
      "header": "Approach",
      "question": "Which mode should we use?",
      "multiSelect": false,
      "allowCustomAnswer": true,
      "options": [
        ["label": "Plan", "description": "Read-only first"],
        ["label": "Default", "description": "Implement directly"],
      ],
    ]],
  ])
  #expect(enriched?.questions.count == 1)
  #expect(enriched?.questions.first?.allowCustomAnswer == true)
  #expect(enriched?.questions.first?.options.map(\.label) == ["Plan", "Default"])
}

@Test func threadProjectionDecodesPendingRequestAndRunState() {
  let decoded = ThreadDecoder.decodeProjection([
    "thread": ["id": "t1", "title": "Chat"],
    "runs": [
      ["id": "r1", "status": "completed"],
      ["id": "r2", "status": "waiting"],
    ],
    "runtimeRequests": [
      ["id": "old-req", "kind": "command", "status": "resolved", "createdAt": "2027-01-01T00:00:00.000Z"],
      ["id": "live-req", "kind": "command", "status": "pending", "createdAt": "2027-01-01T00:01:00.000Z"],
    ],
    "visibleTurnItems": [
      [
        "item": [
          "id": "item-1",
          "type": "approval_request",
          "requestId": "live-req",
          "requestKind": "command",
          "prompt": "Run swift test?",
          "options": [["decision": "accept", "label": "Run"]],
        ]
      ],
    ],
  ])
  #expect(decoded.status == "waiting")
  #expect(decoded.activeRunId == "r2")
  #expect(decoded.pendingRequest?.id == "live-req")
  #expect(decoded.pendingRequest?.summary == "Run swift test?")
  #expect(decoded.pendingRequest?.options.first?.decision == "accept")
}

@Test func threadStreamReducerAppliesTextDeltasAndEvents() {
  let initial = ThreadProjection(
    threadId: "t1",
    title: "Chat",
    messages: [ConversationMessage(id: "m1", role: "assistant", text: "Hel", streaming: true, createdAt: nil)],
    rows: [
      TranscriptRow(id: "ti1", kind: "assistant_message", title: "Assistant", body: "Hel", detail: "", streaming: true),
      TranscriptRow(id: "r1", kind: "reasoning", title: "Thinking", body: "Step ", detail: "", streaming: true),
    ],
    snapshotSequence: 1,
    subagents: [],
    modelLabel: "Codex",
    workedForLabel: ""
  )

  let appended = ThreadStreamReducer.applyTextDelta([
    "kind": "text-delta",
    "target": "message",
    "id": "m1",
    "mirrorItemId": "ti1",
    "offset": 3,
    "chunk": "lo!",
    "done": true,
  ], to: initial)
  #expect(appended?.messages.first?.text == "Hello!")
  #expect(appended?.messages.first?.streaming == false)
  #expect(appended?.rows.first?.body == "Hello!")
  #expect(appended?.rows.first?.streaming == false)

  let mismatch = ThreadStreamReducer.applyTextDelta([
    "kind": "text-delta",
    "target": "message",
    "id": "m1",
    "offset": 0,
    "chunk": "nope",
  ], to: initial)
  #expect(mismatch == nil)

  let reasoningDelta = ThreadStreamReducer.applyTextDelta([
    "kind": "text-delta",
    "target": "turn-item",
    "id": "r1",
    "offset": 5,
    "chunk": "1",
    "done": false,
  ], to: appended)
  #expect(reasoningDelta?.rows.last?.body == "Step 1")
  #expect(reasoningDelta?.rows.last?.streaming == true)

  let runStarted = ThreadStreamReducer.applyEvent([
    "type": "run.updated",
    "payload": ["id": "run-9", "status": "running"],
  ], to: reasoningDelta)
  #expect(runStarted?.status == "running")
  #expect(runStarted?.activeRunId == "run-9")

  let requestPending = ThreadStreamReducer.applyEvent(
    [
      "type": "runtime-request.updated",
      "payload": ["id": "req-9", "kind": "command", "status": "pending", "createdAt": "2027-01-01T00:03:00.000Z"],
    ],
    to: runStarted,
    pendingDetailsByRequestId: [
      "req-9": ["type": "approval_request", "requestId": "req-9", "prompt": "Allow ls?"]
    ]
  )
  #expect(requestPending?.pendingRequest?.id == "req-9")
  #expect(requestPending?.pendingRequest?.summary == "Allow ls?")

  let requestResolved = ThreadStreamReducer.applyEvent([
    "type": "runtime-request.updated",
    "payload": ["id": "req-9", "kind": "command", "status": "resolved"],
  ], to: requestPending)
  #expect(requestResolved?.pendingRequest == nil)

  let runFailed = ThreadStreamReducer.applyEvent([
    "type": "run.updated",
    "payload": ["id": "run-9", "status": "failed", "error": "Boom"],
  ], to: requestResolved)
  #expect(runFailed?.status == "failed")
  #expect(runFailed?.activeRunId == nil)
  #expect(runFailed?.lastError == "Boom")

  var shellThread = ThreadShell(id: "t1", projectId: "p1", title: "Old", status: "running", activeRunId: "run-9")
  ThreadStreamReducer.applyThreadPatch([
    "title": "New",
    "status": "idle",
    "activeRunId": NSNull(),
    "lastError": "Transient",
    "pendingRuntimeRequest": ["id": "req-patch", "kind": "permission"],
  ], to: &shellThread)
  #expect(shellThread.title == "New")
  #expect(shellThread.status == "idle")
  #expect(shellThread.activeRunId == nil)
  #expect(shellThread.lastError == "Transient")
  #expect(shellThread.pendingRuntimeRequest?.id == "req-patch")
}

@Test func environmentHTTPErrorFormattingUsesPlainEnglish() {
  let expired = EnvironmentHTTP.humanReadableError(
    status: 401,
    body: """
    {"_tag":"EnvironmentAuthInvalidError","code":"auth_invalid","reason":"invalid_credential","credentialFailureReason":"session_expired","traceId":"6dd0e073e4e7374f3008a8792e0159b9"}
    """
  )
  #expect(expired == "Your session expired. Pair this device again.")
  #expect(!expired.contains("_tag"))
  #expect(!expired.contains("traceId"))

  #expect(
    EnvironmentHTTP.humanReadableError(status: 401, body: #"{"code":"invalid_pairing_code"}"#)
      == "That pairing link or code is invalid or expired. Generate a new one and try again."
  )
  #expect(
    EnvironmentHTTP.humanReadableError(status: 400, body: #"{"reason":"pairing_expired"}"#)
      == "That pairing link or code is invalid or expired. Generate a new one and try again."
  )
  #expect(
    EnvironmentHTTP.humanReadableError(status: 401, body: #"{"code":"invalid_token"}"#)
      == "That pairing link or code is invalid or expired. Generate a new one and try again."
  )
  #expect(
    EnvironmentHTTP.humanReadableError(status: 401, body: #"{"code":"auth_invalid"}"#)
      == "Authentication failed. Pair this device again."
  )
  #expect(
    EnvironmentHTTP.humanReadableError(status: 403, body: #"{"_tag":"Forbidden","traceId":"abc"}"#)
      == "This device doesn't have permission for that environment."
  )
  #expect(
    EnvironmentHTTP.humanReadableError(status: 400, body: #"{"message":"Project path does not exist."}"#)
      == "Project path does not exist."
  )

  let fallback = EnvironmentHTTP.humanReadableError(
    status: 500,
    body: #"{"_tag":"InternalError","traceId":"abc123"}"#
  )
  #expect(fallback == "Request failed (HTTP 500).")
  #expect(!fallback.contains("_tag"))
  #expect(!fallback.contains("traceId"))
}
