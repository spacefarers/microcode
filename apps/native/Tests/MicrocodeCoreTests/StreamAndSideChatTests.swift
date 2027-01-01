import Foundation
import Testing

@testable import MicrocodeCore

private func makeSampleProjection(messageId: String = "m1", text: String = "Hello", rowId: String = "m1")
  -> ThreadProjection
{
  ThreadProjection(
    threadId: "t1",
    title: "Test",
    messages: [
      ConversationMessage(
        id: messageId,
        role: "assistant",
        text: text,
        streaming: true,
        createdAt: "2027-01-01T10:00:00.000Z"
      )
    ],
    rows: [
      TranscriptRow(
        id: rowId,
        kind: "assistant_message",
        title: "Assistant",
        body: text,
        detail: "",
        streaming: true,
        createdAt: "2027-01-01T10:00:00.000Z"
      )
    ],
    snapshotSequence: 1,
    subagents: [],
    modelLabel: "",
    workedForLabel: "",
    status: "running"
  )
}

@Test func textDeltaAppendsOverlapsAndFlagsGaps() {
  let base = makeSampleProjection(messageId: "m1", text: "Hello", rowId: "ti1")

  let appended = ThreadStreamReducer.applyTextDeltaDetailed(
    ["target": "message", "id": "m1", "mirrorItemId": "ti1", "offset": 5, "chunk": " 😀 world", "done": false],
    to: base
  )
  guard case .applied(let p1) = appended else {
    Issue.record("expected applied delta")
    return
  }
  #expect(p1.messages[0].text == "Hello 😀 world")
  #expect(p1.rows[0].body == "Hello 😀 world")

  // UTF-16 length of "Hello 😀 world" is 14 (emoji is 2 UTF-16 code units).
  let overlapping = ThreadStreamReducer.applyTextDeltaDetailed(
    ["target": "message", "id": "m1", "mirrorItemId": "ti1", "offset": 12, "chunk": "ld!", "done": true],
    to: p1
  )
  guard case .applied(let p2) = overlapping else {
    Issue.record("expected overlapping tail to apply")
    return
  }
  #expect(p2.messages[0].text == "Hello 😀 world!")
  #expect(p2.rows[0].body == "Hello 😀 world!")
  #expect(p2.messages[0].streaming == false)
  #expect(p2.rows[0].streaming == false)

  // Missing chunk gap triggers resync instead of silently cutting off text.
  let gap = ThreadStreamReducer.applyTextDeltaDetailed(
    ["target": "message", "id": "m1", "offset": 99, "chunk": "lost"],
    to: p2
  )
  guard case .needsResync = gap else {
    Issue.record("expected needsResync on offset gap")
    return
  }

  // Delta referencing an unknown message triggers resync.
  let missing = ThreadStreamReducer.applyTextDeltaDetailed(
    ["target": "message", "id": "m-unknown", "offset": 0, "chunk": "hi"],
    to: p2
  )
  guard case .needsResync = missing else {
    Issue.record("expected needsResync on missing base message")
    return
  }
}

@Test func emptyMessageUpdateNeverWipesExistingText() {
  let base = makeSampleProjection(messageId: "m1", text: "Keep this full response")
  let updated = ThreadStreamReducer.applyEvent(
    [
      "type": "message.updated",
      "payload": ["id": "m1", "role": "assistant", "text": "", "streaming": false],
    ],
    to: base
  )
  #expect(updated?.messages[0].text == "Keep this full response")
  #expect(updated?.rows[0].body == "Keep this full response")
  #expect(updated?.messages[0].streaming == false)
}

@Test func sideChatSplitsInheritedContextFromNewTurns() {
  let rows = [
    TranscriptRow(
      id: "r1",
      kind: "user_message",
      title: "You",
      body: "Parent Q",
      detail: "",
      streaming: false,
      createdAt: "2027-01-01T10:00:00.000Z"
    ),
    TranscriptRow(
      id: "r2",
      kind: "assistant_message",
      title: "Assistant",
      body: "Parent A",
      detail: "",
      streaming: false,
      createdAt: "2027-01-01T10:01:00.000Z"
    ),
    TranscriptRow(
      id: "r3",
      kind: "user_message",
      title: "You",
      body: "Side Q",
      detail: "",
      streaming: false,
      createdAt: "2027-01-01T10:05:00.000Z"
    ),
  ]
  let split = SideChatCommands.splitInheritedRows(rows, sideChatCreatedAt: "2027-01-01T10:04:00.000Z")
  #expect(split.inherited.map(\.id) == ["r1", "r2"])
  #expect(split.current.map(\.id) == ["r3"])

  let noCutoff = SideChatCommands.splitInheritedRows(rows, sideChatCreatedAt: nil)
  #expect(noCutoff.inherited.isEmpty)
  #expect(noCutoff.current.count == 3)
}

@Test func sideChatHistoryFiltersAndSortsNewestFirst() {
  func shell(id: String, parent: String?, sideChat: Bool, updated: String, archived: String? = nil) -> ThreadShell {
    ThreadShell(
      id: id,
      projectId: "p1",
      title: id,
      status: "idle",
      archivedAt: archived,
      parentThreadId: parent,
      updatedAt: updated,
      createdAt: updated,
      sideChat: sideChat,
      latestUserMessageAt: updated
    )
  }

  let threads = [
    shell(id: "old", parent: "p", sideChat: true, updated: "2027-01-01T09:00:00Z"),
    shell(id: "new", parent: "p", sideChat: true, updated: "2027-01-01T11:00:00Z"),
    shell(id: "archived", parent: "p", sideChat: true, updated: "2027-01-01T12:00:00Z", archived: "2027-01-01T12:01:00Z"),
    shell(id: "other-parent", parent: "q", sideChat: true, updated: "2027-01-01T13:00:00Z"),
    shell(id: "not-side", parent: "p", sideChat: false, updated: "2027-01-01T14:00:00Z"),
  ]
  #expect(SideChatCommands.all(in: threads, parentThreadId: "p").map(\.id) == ["new", "old"])
}
