import Foundation

/// Fork, reuse, close, and composer-context helpers for a side chat.
/// Mirrors `packages/client-runtime/src/operations/commands.ts` `forkSideChat`
/// and the web side-chat pane actions.
public enum SideChatCommands {
  public static let title = "Side chat"
  public static let addToChatUnavailable = "Available after the first message."
  public static let contextDividerPrefix = "Context from"

  public static func forkPayload(
    commandId: String,
    sourceThreadId: String,
    targetThreadId: String,
    creationSource: String
  ) -> [String: Any] {
    [
      "type": "thread.fork",
      "commandId": commandId,
      "createdBy": "user",
      "creationSource": creationSource,
      "sourceThreadId": sourceThreadId,
      "targetThreadId": targetThreadId,
      "sourcePoint": ["type": "latest_stable"],
      "sideChat": true,
      "title": title,
    ]
  }

  public static func deletePayload(commandId: String, threadId: String, onlyIfUnused: Bool) -> [String: Any] {
    var payload: [String: Any] = [
      "type": "thread.delete",
      "commandId": commandId,
      "threadId": threadId,
    ]
    if onlyIfUnused {
      payload["onlyIfUnused"] = true
    }
    return payload
  }

  public static func canOpen(parent: ThreadShell?) -> Bool {
    guard let parent else { return false }
    return parent.latestUserMessageAt != nil || parent.latestVisibleMessage != nil
  }

  public static func canAddToChat(sideChat: ThreadShell?) -> Bool {
    sideChat?.latestUserMessageAt != nil
  }

  public static func all(in threads: [ThreadShell], parentThreadId: String) -> [ThreadShell] {
    threads
      .filter { $0.sideChat && $0.parentThreadId == parentThreadId && $0.archivedAt == nil }
      .sorted { $0.activityTimestamp > $1.activityTimestamp }
  }

  public static func existing(in threads: [ThreadShell], parentThreadId: String) -> ThreadShell? {
    all(in: threads, parentThreadId: parentThreadId).first
  }

  /// Splits a forked side chat's rows into inherited parent context vs messages created after the fork.
  public static func splitInheritedRows(
    _ rows: [TranscriptRow],
    sideChatCreatedAt: String?
  ) -> (inherited: [TranscriptRow], current: [TranscriptRow]) {
    let withFrac = ISO8601DateFormatter()
    withFrac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    let basic = ISO8601DateFormatter()
    basic.formatOptions = [.withInternetDateTime]
    func parse(_ value: String) -> Date? {
      withFrac.date(from: value) ?? basic.date(from: value)
    }
    guard let rawCutoff = sideChatCreatedAt, let cutoff = parse(rawCutoff) else {
      return ([], rows)
    }
    var splitIndex = 0
    for (idx, row) in rows.enumerated() {
      if let rawTs = row.createdAt, let ts = parse(rawTs), ts >= cutoff {
        splitIndex = idx
        break
      }
      splitIndex = idx + 1
    }
    return (Array(rows.prefix(splitIndex)), Array(rows.dropFirst(splitIndex)))
  }

  public static func contextLabel(parentTitle: String) -> String {
    "\(contextDividerPrefix) \(parentTitle)"
  }

  /// Inserts the same thread-context markdown the web composer stores for Add to chat.
  public static func addToChatDraft(existing: String, title: String, threadId: String) -> String {
    let label = title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? Self.title : title
    let chip = "[\(label)](t3-context://v1/thread/thread:\(threadId))"
    let trimmed = existing.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { return chip }
    if trimmed.contains(chip) { return existing }
    return existing.hasSuffix(" ") ? existing + chip : existing + " " + chip
  }
}

public enum SurfaceCopy {
  public static let browserUnavailable = "Only available in the desktop app."
  public static let browserPreviewWeb = "Preview is only available in the T3 Code desktop app."
  public static let needsProject = "Available when a project is open."
  public static let needsGit = "Available for Git repositories."
  public static let pullRequestEmpty = "No pull request on this branch yet."
  public static let linkedEmpty = "No linked items available."
  public static let linkedNone = "No linked pull requests"
  public static let linkedHelp =
    "Pull requests the agent opens from this thread land here. Link one yourself from a URL or a number."
  public static let deviceNeedsThread = "Available from a thread."
  public static let subagentsTabEmpty = "No subagents in this thread yet."
  public static let subagentsPanelEmpty = "No subagents yet"
  public static let sideChatUnavailable = SideChatCommands.addToChatUnavailable
  public static let diffEmpty = "No net changes in this selection."
  public static let terminalEmpty = "No terminal sessions for this thread yet."
  public static let deviceHubMissing = "Hub: Not installed"
  public static let deviceAgentMissing = "agent-device: Not installed"
}
