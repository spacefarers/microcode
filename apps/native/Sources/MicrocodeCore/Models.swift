import Foundation

public struct EnvironmentDescriptor: Equatable, Sendable {
  public var environmentId: String
  public var label: String
  public var serverVersion: String
  public var orchestrationProtocolVersion: Int
  public var alwaysOn: Bool
  public var accessTokenRenewal: Bool
  public var capabilities: [String: AnySendable]

  public static func decode(_ object: [String: Any]) throws -> EnvironmentDescriptor {
    guard let environmentId = JSONDictionary.string(object, "environmentId"),
      let label = JSONDictionary.string(object, "label"),
      let serverVersion = JSONDictionary.string(object, "serverVersion")
    else {
      throw MicrocodeError.decode("Environment descriptor is missing required fields.")
    }
    let capabilities = JSONDictionary.dict(object, "capabilities") ?? [:]
    return EnvironmentDescriptor(
      environmentId: environmentId,
      label: label,
      serverVersion: serverVersion,
      orchestrationProtocolVersion: JSONDictionary.int(object, "orchestrationProtocolVersion") ?? 1,
      alwaysOn: JSONDictionary.bool(object, "alwaysOn") ?? true,
      accessTokenRenewal: JSONDictionary.bool(capabilities, "accessTokenRenewal") ?? false,
      capabilities: capabilities.mapValues { AnySendable($0) }
    )
  }
}

public struct AnySendable: @unchecked Sendable, Equatable {
  public let value: Any
  public init(_ value: Any) { self.value = value }
  public static func == (lhs: AnySendable, rhs: AnySendable) -> Bool {
    String(describing: lhs.value) == String(describing: rhs.value)
  }
}

public struct ProjectShell: Identifiable, Equatable, Sendable, Hashable {
  public var id: String
  public var title: String
  public var workspaceRoot: String
}

public struct PendingRuntimeRequestOption: Equatable, Sendable, Hashable {
  public var decision: String?
  public var label: String
  public var value: String?
  public var description: String?
  public var warning: String?
  public var scope: String?

  public init(
    decision: String? = nil,
    label: String,
    value: String? = nil,
    description: String? = nil,
    warning: String? = nil,
    scope: String? = nil
  ) {
    self.decision = decision
    self.label = label
    self.value = value
    self.description = description
    self.warning = warning
    self.scope = scope
  }
}

public struct PendingRuntimeRequestQuestion: Identifiable, Equatable, Sendable, Hashable {
  public var id: String
  public var header: String
  public var question: String
  public var options: [PendingRuntimeRequestOption]
  public var multiSelect: Bool
  public var minSelections: Int?
  public var allowCustomAnswer: Bool
  public var initialAnswer: String?
  public var required: Bool

  public init(
    id: String,
    header: String,
    question: String,
    options: [PendingRuntimeRequestOption] = [],
    multiSelect: Bool = false,
    minSelections: Int? = nil,
    allowCustomAnswer: Bool = false,
    initialAnswer: String? = nil,
    required: Bool = true
  ) {
    self.id = id
    self.header = header
    self.question = question
    self.options = options
    self.multiSelect = multiSelect
    self.minSelections = minSelections
    self.allowCustomAnswer = allowCustomAnswer
    self.initialAnswer = initialAnswer
    self.required = required
  }
}

public struct PendingRuntimeRequest: Identifiable, Equatable, Sendable, Hashable {
  public var id: String
  public var kind: String
  public var title: String
  public var summary: String
  public var command: String?
  public var path: String?
  public var options: [PendingRuntimeRequestOption]
  public var questions: [PendingRuntimeRequestQuestion]
  public var blocking: Bool
  public var userOnly: Bool
  public var createdAt: String?
  public var raw: [String: String]

  public init(
    id: String,
    kind: String,
    title: String,
    summary: String = "",
    command: String? = nil,
    path: String? = nil,
    options: [PendingRuntimeRequestOption] = [],
    questions: [PendingRuntimeRequestQuestion] = [],
    blocking: Bool = true,
    userOnly: Bool = false,
    createdAt: String? = nil,
    raw: [String: String] = [:]
  ) {
    self.id = id
    self.kind = kind
    self.title = title
    self.summary = summary
    self.command = command
    self.path = path
    self.options = options
    self.questions = questions
    self.blocking = blocking
    self.userOnly = userOnly
    self.createdAt = createdAt
    self.raw = raw
  }

  public static func decode(_ object: [String: Any]) -> PendingRuntimeRequest? {
    guard let id = nonEmptyString(object, "id") else { return nil }
    let kind = nonEmptyString(object, "kind") ?? nonEmptyString(object, "requestKind") ?? "permission"
    let title =
      nonEmptyString(object, "title")
      ?? nonEmptyString(object, "header")
      ?? nonEmptyString(object, "appName")
      ?? defaultTitle(for: kind)
    let summary =
      nonEmptyString(object, "prompt")
      ?? nonEmptyString(object, "summary")
      ?? nonEmptyString(object, "reason")
      ?? nonEmptyString(object, "message")
      ?? nonEmptyString(object, "question")
      ?? ""
    let command = nonEmptyString(object, "command") ?? extractCommand(from: object)
    let path =
      nonEmptyString(object, "path")
      ?? nonEmptyString(object, "filePath")
      ?? nonEmptyString(object, "fileName")
    let options = decodeOptions(object["options"])
    let questions = decodeQuestions(object["questions"])
    return PendingRuntimeRequest(
      id: id,
      kind: kind,
      title: title,
      summary: summary,
      command: command,
      path: path,
      options: options,
      questions: questions,
      blocking: JSONDictionary.bool(object, "blocking") ?? true,
      userOnly: JSONDictionary.bool(object, "userOnly") ?? false,
      createdAt: nonEmptyString(object, "createdAt"),
      raw: stringifyRaw(object)
    )
  }

  public func enriched(fromTurnItem value: [String: Any]) -> PendingRuntimeRequest {
    let item = JSONDictionary.dict(value, "item") ?? value
    var next = self
    if let itemKind = Self.nonEmptyString(item, "requestKind"), next.kind.isEmpty {
      next.kind = itemKind
    }
    if next.title == Self.defaultTitle(for: next.kind),
      let explicitTitle = Self.nonEmptyString(item, "title") ?? Self.nonEmptyString(item, "header") ?? Self.nonEmptyString(item, "appName")
    {
      next.title = explicitTitle
    }
    if let summary =
      Self.nonEmptyString(item, "prompt")
      ?? Self.nonEmptyString(item, "summary")
      ?? Self.nonEmptyString(item, "reason")
      ?? Self.nonEmptyString(item, "message")
    {
      next.summary = summary
    }
    if let command = Self.nonEmptyString(item, "command") ?? Self.extractCommand(from: item) {
      next.command = command
    }
    if let path =
      Self.nonEmptyString(item, "path")
      ?? Self.nonEmptyString(item, "filePath")
      ?? Self.nonEmptyString(item, "fileName")
    {
      next.path = path
    }
    let decodedOptions = Self.decodeOptions(item["options"])
    if !decodedOptions.isEmpty {
      next.options = decodedOptions
    }
    let decodedQuestions = Self.decodeQuestions(item["questions"])
    if !decodedQuestions.isEmpty {
      next.questions = decodedQuestions
    }
    for (key, val) in Self.stringifyRaw(item) where next.raw[key] == nil {
      next.raw[key] = val
    }
    return next
  }

  private static func defaultTitle(for kind: String) -> String {
    switch kind {
    case "user_input": return "Input requested"
    case "command": return "Command approval"
    case "file-change": return "File change approval"
    case "file-read": return "File read approval"
    case "mcp-elicitation": return "MCP request"
    case "dynamic_tool_call": return "Tool call approval"
    case "auth_refresh": return "Authentication required"
    case "permission": return "Permission approval"
    default: return kind.replacingOccurrences(of: "_", with: " ").replacingOccurrences(of: "-", with: " ").capitalized
    }
  }

  private static func decodeOptions(_ raw: Any?) -> [PendingRuntimeRequestOption] {
    (raw as? [Any] ?? []).compactMap { entry in
      guard let option = entry as? [String: Any], let label = nonEmptyString(option, "label") else { return nil }
      return PendingRuntimeRequestOption(
        decision: nonEmptyString(option, "decision"),
        label: label,
        value: JSONDictionary.string(option, "value"),
        description: nonEmptyString(option, "description"),
        warning: nonEmptyString(option, "warning"),
        scope: nonEmptyString(option, "scope")
      )
    }
  }

  private static func decodeQuestions(_ raw: Any?) -> [PendingRuntimeRequestQuestion] {
    (raw as? [Any] ?? []).compactMap { entry in
      guard let question = entry as? [String: Any],
        let id = nonEmptyString(question, "id"),
        let text = nonEmptyString(question, "question")
      else { return nil }
      return PendingRuntimeRequestQuestion(
        id: id,
        header: nonEmptyString(question, "header") ?? id,
        question: text,
        options: decodeOptions(question["options"]),
        multiSelect: JSONDictionary.bool(question, "multiSelect") ?? false,
        minSelections: JSONDictionary.int(question, "minSelections"),
        allowCustomAnswer: JSONDictionary.bool(question, "allowCustomAnswer") ?? false,
        initialAnswer: JSONDictionary.string(question, "initialAnswer"),
        required: JSONDictionary.bool(question, "required") ?? true
      )
    }
  }

  private static func extractCommand(from object: [String: Any]) -> String? {
    if let input = JSONDictionary.dict(object, "input"), let cmd = nonEmptyString(input, "command") {
      return cmd
    }
    return nonEmptyString(object, "input")
  }

  private static func nonEmptyString(_ object: [String: Any], _ key: String) -> String? {
    guard let value = JSONDictionary.string(object, key) else { return nil }
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty ? nil : trimmed
  }

  private static func stringifyRaw(_ object: [String: Any]) -> [String: String] {
    var result: [String: String] = [:]
    for (key, value) in object {
      if value is NSNull { continue }
      if let string = value as? String {
        result[key] = string
      } else if let bool = value as? Bool {
        result[key] = bool ? "true" : "false"
      } else if let int = value as? Int {
        result[key] = String(int)
      } else if let double = value as? Double {
        result[key] = String(double)
      } else if JSONSerialization.isValidJSONObject(value),
        let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]),
        let text = String(data: data, encoding: .utf8)
      {
        result[key] = text
      } else {
        result[key] = String(describing: value)
      }
    }
    return result
  }
}

public struct ThreadShell: Identifiable, Equatable, Sendable, Hashable {
  public var id: String
  public var projectId: String
  public var title: String
  public var status: String
  public var pinnedAt: String?
  public var snoozedUntil: String?
  public var archivedAt: String?
  public var settledAt: String?
  public var latestVisibleMessage: String?
  public var activeRunId: String?
  public var worktreePath: String?
  public var parentThreadId: String?
  public var updatedAt: String?
  public var createdAt: String?
  public var branch: String?
  public var sideChat: Bool
  public var latestUserMessageAt: String?
  public var linkedPullRequests: [PullRequestRow]
  public var lastError: String?
  public var pendingRuntimeRequest: PendingRuntimeRequest?

  public init(
    id: String,
    projectId: String,
    title: String,
    status: String,
    pinnedAt: String? = nil,
    snoozedUntil: String? = nil,
    archivedAt: String? = nil,
    settledAt: String? = nil,
    latestVisibleMessage: String? = nil,
    activeRunId: String? = nil,
    worktreePath: String? = nil,
    parentThreadId: String? = nil,
    updatedAt: String? = nil,
    createdAt: String? = nil,
    branch: String? = nil,
    sideChat: Bool = false,
    latestUserMessageAt: String? = nil,
    linkedPullRequests: [PullRequestRow] = [],
    lastError: String? = nil,
    pendingRuntimeRequest: PendingRuntimeRequest? = nil
  ) {
    self.id = id
    self.projectId = projectId
    self.title = title
    self.status = status
    self.pinnedAt = pinnedAt
    self.snoozedUntil = snoozedUntil
    self.archivedAt = archivedAt
    self.settledAt = settledAt
    self.latestVisibleMessage = latestVisibleMessage
    self.activeRunId = activeRunId
    self.worktreePath = worktreePath
    self.parentThreadId = parentThreadId
    self.updatedAt = updatedAt
    self.createdAt = createdAt
    self.branch = branch
    self.sideChat = sideChat
    self.latestUserMessageAt = latestUserMessageAt
    self.linkedPullRequests = linkedPullRequests
    self.lastError = lastError
    self.pendingRuntimeRequest = pendingRuntimeRequest
  }

  public var activityTimestamp: String {
    latestUserMessageAt ?? updatedAt ?? createdAt ?? ""
  }
}

public struct ConversationMessage: Identifiable, Equatable, Sendable {
  public var id: String
  public var role: String
  public var text: String
  public var streaming: Bool
  public var createdAt: String?
}

public struct TranscriptRow: Identifiable, Equatable, Sendable {
  public var id: String
  public var kind: String
  public var title: String
  public var body: String
  public var detail: String
  public var streaming: Bool
  public var createdAt: String?

  public init(
    id: String,
    kind: String,
    title: String,
    body: String,
    detail: String,
    streaming: Bool,
    createdAt: String? = nil
  ) {
    self.id = id
    self.kind = kind
    self.title = title
    self.body = body
    self.detail = detail
    self.streaming = streaming
    self.createdAt = createdAt
  }
}

public enum TranscriptGrouping {
  public static let toolKinds: Set<String> = ["command_execution", "file_change", "file_search"]

  public static func toolRuns(in rows: [TranscriptRow]) -> [[TranscriptRow]] {
    var runs: [[TranscriptRow]] = []
    var current: [TranscriptRow] = []
    for row in rows {
      if toolKinds.contains(row.kind) {
        current.append(row)
      } else if !current.isEmpty {
        runs.append(current)
        current = []
      }
    }
    if !current.isEmpty { runs.append(current) }
    return runs
  }
}

public struct TranscriptFold: Equatable, Sendable {
  public var work: [TranscriptRow]
  public var trailing: [TranscriptRow]
  public var workLabel: String

  public static func split(rows: [TranscriptRow], workedForLabel: String) -> TranscriptFold {
    guard let lastAssistant = rows.lastIndex(where: { $0.kind == "assistant_message" }),
      lastAssistant > 0
    else {
      return TranscriptFold(work: [], trailing: rows, workLabel: "")
    }
    let prefix = Array(rows[..<lastAssistant])
    let leading = prefix.filter { $0.kind == "user_message" }
    let work = prefix.filter { $0.kind != "user_message" }
    let trailing = leading + Array(rows[lastAssistant...])
    let label = workedForLabel.isEmpty ? (work.isEmpty ? "" : "Worked") : workedForLabel
    return TranscriptFold(work: work, trailing: trailing, workLabel: work.isEmpty ? "" : label)
  }
}

public struct ThreadProjection: Equatable, Sendable {
  public var threadId: String
  public var title: String
  public var messages: [ConversationMessage]
  public var rows: [TranscriptRow]
  public var snapshotSequence: Int
  public var subagents: [ThreadShell]
  public var modelLabel: String
  public var workedForLabel: String
  public var status: String
  public var activeRunId: String?
  public var lastError: String?
  public var pendingRequest: PendingRuntimeRequest?

  public init(
    threadId: String,
    title: String,
    messages: [ConversationMessage],
    rows: [TranscriptRow],
    snapshotSequence: Int,
    subagents: [ThreadShell],
    modelLabel: String,
    workedForLabel: String,
    status: String = "idle",
    activeRunId: String? = nil,
    lastError: String? = nil,
    pendingRequest: PendingRuntimeRequest? = nil
  ) {
    self.threadId = threadId
    self.title = title
    self.messages = messages
    self.rows = rows
    self.snapshotSequence = snapshotSequence
    self.subagents = subagents
    self.modelLabel = modelLabel
    self.workedForLabel = workedForLabel
    self.status = status
    self.activeRunId = activeRunId
    self.lastError = lastError
    self.pendingRequest = pendingRequest
  }
}

public enum WorkedFor {
  public static func label(from projection: [String: Any]) -> String {
    let thread = JSONDictionary.dict(projection, "thread") ?? [:]
    let runs = JSONDictionary.array(projection, "runs") ?? []
    let lastRun = runs.last as? [String: Any]
    let started =
      JSONDictionary.string(lastRun ?? [:], "startedAt")
      ?? JSONDictionary.string(lastRun ?? [:], "workStartedAt")
      ?? JSONDictionary.string(thread, "latestRunStartedAt")
      ?? JSONDictionary.string(thread, "activityRunStartedAt")
    let completed =
      JSONDictionary.string(lastRun ?? [:], "completedAt")
      ?? JSONDictionary.string(thread, "latestRunCompletedAt")
    guard let started, let completed, let start = parse(started), let end = parse(completed) else {
      return rowsHaveWork(projection) ? "Worked" : ""
    }
    return "Worked for \(format(end.timeIntervalSince(start)))"
  }

  public static func format(_ interval: TimeInterval) -> String {
    let seconds = max(0, interval)
    if seconds < 10 {
      return String(format: "%.1fs", seconds)
    }
    if seconds < 60 {
      return "\(Int(seconds.rounded()))s"
    }
    let minutes = Int(seconds) / 60
    let remain = Int(seconds) % 60
    return remain == 0 ? "\(minutes)m" : "\(minutes)m \(remain)s"
  }

  private static func parse(_ raw: String) -> Date? {
    let withFraction = ISO8601DateFormatter()
    withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return withFraction.date(from: raw) ?? ISO8601DateFormatter().date(from: raw)
  }

  private static func rowsHaveWork(_ projection: [String: Any]) -> Bool {
    let items = JSONDictionary.array(projection, "visibleTurnItems") ?? []
    return items.contains { item in
      let wrapper = item as? [String: Any] ?? [:]
      let row = JSONDictionary.dict(wrapper, "item") ?? wrapper
      let type = JSONDictionary.string(row, "type") ?? ""
      return TranscriptGrouping.toolKinds.contains(type) || type == "reasoning" || type == "todo_list"
    }
  }
}

public struct ProviderRow: Identifiable, Equatable, Sendable, Hashable {
  public var id: String
  public var name: String
  public var detail: String
  public var ready: Bool
  public var model: String

  public init(id: String, name: String, detail: String, ready: Bool, model: String) {
    self.id = id
    self.name = name
    self.detail = detail
    self.ready = ready
    self.model = model
  }
}

public struct PullRequestRow: Identifiable, Equatable, Sendable, Hashable {
  public var id: String
  public var title: String
  public var number: Int
  public var repository: String
  public var author: String
  public var status: String
  public var updatedAt: String
  public var projectId: String
  public var host: String?

  public init(
    id: String,
    title: String,
    number: Int,
    repository: String,
    author: String,
    status: String,
    updatedAt: String,
    projectId: String = "",
    host: String? = nil
  ) {
    self.id = id
    self.title = title
    self.number = number
    self.repository = repository
    self.author = author
    self.status = status
    self.updatedAt = updatedAt
    self.projectId = projectId
    self.host = host
  }
}

public struct IssueRow: Identifiable, Equatable, Sendable, Hashable {
  public var id: String
  public var title: String
  public var number: Int
  public var displayKey: String
  public var author: String
  public var updatedAt: String
  public var projectId: String
  public var tracker: String
  public var host: String?
  public var scope: String
  public var key: String
  public var status: String

  public init(
    id: String,
    title: String,
    number: Int,
    displayKey: String = "",
    author: String,
    updatedAt: String,
    projectId: String = "",
    tracker: String = "github",
    host: String? = nil,
    scope: String = "",
    key: String = "",
    status: String = ""
  ) {
    self.id = id
    self.title = title
    self.number = number
    self.displayKey = displayKey
    self.author = author
    self.updatedAt = updatedAt
    self.projectId = projectId
    self.tracker = tracker
    self.host = host
    self.scope = scope
    self.key = key
    self.status = status
  }
}

public struct ReviewCheckItem: Identifiable, Equatable, Sendable {
  public var id: String
  public var name: String
  public var status: String
  public var conclusion: String
}

public struct ItemCommentModel: Identifiable, Equatable, Sendable {
  public var id: String
  public var author: String
  public var body: String
  public var createdAt: String
}

public struct PullRequestDetailModel: Equatable, Sendable {
  public var projectId: String
  public var repository: String
  public var number: Int
  public var title: String
  public var body: String
  public var url: String
  public var author: String
  public var state: String
  public var isDraft: Bool
  public var mergeability: String
  public var headBranch: String
  public var baseBranch: String
  public var headSha: String?
  public var additions: Int
  public var deletions: Int
  public var changedFiles: Int
  public var labels: [String]
  public var checks: [ReviewCheckItem]
  public var canMerge: Bool
  public var canClose: Bool
  public var canReopen: Bool
  public var canMarkReady: Bool

  public static func decode(_ raw: Any) -> PullRequestDetailModel? {
    guard let d = raw as? [String: Any],
      let repository = JSONDictionary.string(d, "repository"),
      let number = JSONDictionary.int(d, "number")
    else { return nil }
    let authorDict = JSONDictionary.dict(d, "author")
    let author = JSONDictionary.string(authorDict ?? [:], "login")
      ?? JSONDictionary.string(authorDict ?? [:], "name")
      ?? JSONDictionary.string(d, "author")
      ?? ""
    let labels = (JSONDictionary.array(d, "labels") ?? []).compactMap { item -> String? in
      if let s = item as? String { return s }
      if let dict = item as? [String: Any] { return JSONDictionary.string(dict, "name") }
      return nil
    }
    let checks = (JSONDictionary.array(d, "checks") ?? []).enumerated().compactMap { idx, item -> ReviewCheckItem? in
      guard let c = item as? [String: Any] else { return nil }
      let name = JSONDictionary.string(c, "name") ?? "Check \(idx + 1)"
      return ReviewCheckItem(
        id: JSONDictionary.string(c, "id") ?? "\(name)-\(idx)",
        name: name,
        status: JSONDictionary.string(c, "status") ?? "",
        conclusion: JSONDictionary.string(c, "conclusion") ?? ""
      )
    }
    let state = JSONDictionary.string(d, "state") ?? "open"
    let isDraft = JSONDictionary.bool(d, "isDraft") ?? false
    let mergeCaps = JSONDictionary.dict(d, "mergeCapabilities") ?? [:]
    let canMerge = (JSONDictionary.bool(mergeCaps, "canMerge") ?? (state.lowercased() == "open" && !isDraft))
    let perms = JSONDictionary.dict(d, "viewerPermissions") ?? [:]
    return PullRequestDetailModel(
      projectId: JSONDictionary.string(d, "projectId") ?? "",
      repository: repository,
      number: number,
      title: JSONDictionary.string(d, "title") ?? "Pull request",
      body: JSONDictionary.string(d, "body") ?? "",
      url: JSONDictionary.string(d, "url") ?? "",
      author: author,
      state: state,
      isDraft: isDraft,
      mergeability: JSONDictionary.string(d, "mergeability") ?? "",
      headBranch: JSONDictionary.string(d, "headBranch") ?? "",
      baseBranch: JSONDictionary.string(d, "baseBranch") ?? "",
      headSha: JSONDictionary.string(d, "headSha"),
      additions: JSONDictionary.int(d, "additions") ?? 0,
      deletions: JSONDictionary.int(d, "deletions") ?? 0,
      changedFiles: JSONDictionary.int(d, "changedFiles") ?? 0,
      labels: labels,
      checks: checks,
      canMerge: canMerge && state.lowercased() == "open",
      canClose: (JSONDictionary.bool(perms, "canClose") ?? true) && state.lowercased() == "open",
      canReopen: (JSONDictionary.bool(perms, "canReopen") ?? true) && state.lowercased() == "closed",
      canMarkReady: state.lowercased() == "open" && isDraft
    )
  }
}

public struct IssueDetailModel: Equatable, Sendable {
  public var projectId: String
  public var tracker: String
  public var scope: String
  public var key: String
  public var displayKey: String
  public var title: String
  public var body: String
  public var url: String
  public var author: String
  public var stateName: String
  public var availableStates: [String]
  public var labels: [String]
  public var comments: [ItemCommentModel]
  public var writable: Bool

  public static func decode(_ raw: Any) -> IssueDetailModel? {
    guard let d = raw as? [String: Any],
      let key = JSONDictionary.string(d, "key")
    else { return nil }
    let authorDict = JSONDictionary.dict(d, "author")
    let author = JSONDictionary.string(authorDict ?? [:], "login")
      ?? JSONDictionary.string(authorDict ?? [:], "name")
      ?? JSONDictionary.string(d, "author")
      ?? ""
    let stateDict = JSONDictionary.dict(d, "state")
    let stateName = JSONDictionary.string(stateDict ?? [:], "name")
      ?? JSONDictionary.string(d, "state")
      ?? ""
    let states = (JSONDictionary.array(d, "states") ?? []).compactMap { item -> String? in
      if let s = item as? String { return s }
      if let dict = item as? [String: Any] { return JSONDictionary.string(dict, "name") }
      return nil
    }
    let labels = (JSONDictionary.array(d, "labels") ?? []).compactMap { item -> String? in
      if let s = item as? String { return s }
      if let dict = item as? [String: Any] { return JSONDictionary.string(dict, "name") }
      return nil
    }
    let comments = (JSONDictionary.array(d, "comments") ?? []).enumerated().compactMap { idx, item -> ItemCommentModel? in
      guard let c = item as? [String: Any] else { return nil }
      let ca = JSONDictionary.dict(c, "author")
      let cAuthor = JSONDictionary.string(ca ?? [:], "login")
        ?? JSONDictionary.string(ca ?? [:], "name")
        ?? JSONDictionary.string(c, "author")
        ?? "Unknown"
      return ItemCommentModel(
        id: JSONDictionary.string(c, "id") ?? "c-\(idx)",
        author: cAuthor,
        body: JSONDictionary.string(c, "body") ?? "",
        createdAt: JSONDictionary.string(c, "createdAt") ?? ""
      )
    }
    return IssueDetailModel(
      projectId: JSONDictionary.string(d, "projectId") ?? "",
      tracker: JSONDictionary.string(d, "tracker") ?? "github",
      scope: JSONDictionary.string(d, "scope") ?? "",
      key: key,
      displayKey: JSONDictionary.string(d, "displayKey") ?? key,
      title: JSONDictionary.string(d, "title") ?? "Issue",
      body: JSONDictionary.string(d, "body") ?? "",
      url: JSONDictionary.string(d, "url") ?? "",
      author: author,
      stateName: stateName,
      availableStates: states,
      labels: labels,
      comments: comments,
      writable: JSONDictionary.bool(d, "writable") ?? true
    )
  }
}

public struct AccessSession: Equatable, Sendable {
  public var accessToken: String
  public var tokenType: String
  public var expiresAt: Date
  public var dpopBound: Bool
}

public struct ShellState: Equatable, Sendable {
  public var snapshotSequence: Int
  public var projects: [ProjectShell]
  public var threads: [ThreadShell]
  public var archivedThreads: [ThreadShell]

  public static let empty = ShellState(snapshotSequence: 0, projects: [], threads: [], archivedThreads: [])

  public mutating func applyProjectEnrichment(_ incoming: [ProjectShell]) {
    for project in incoming {
      if let index = projects.firstIndex(where: { $0.id == project.id }) {
        projects[index] = project
      }
    }
  }
}

public enum ShellDecoder {
  public static func decodeSnapshot(_ value: Any) -> ShellState {
    let expanded = CompactWire.expandShellSnapshot(value) as? [String: Any] ?? [:]
    return ShellState(
      snapshotSequence: JSONDictionary.int(expanded, "snapshotSequence") ?? 0,
      projects: decodeProjects(expanded["projects"]),
      threads: decodeThreads(expanded["threads"]),
      archivedThreads: decodeThreads(expanded["archivedThreads"])
    )
  }

  public static func decodeProjects(_ value: Any?) -> [ProjectShell] {
    (value as? [Any] ?? []).compactMap { item in
      guard var object = item as? [String: Any] else { return nil }
      CompactWire.expandProject(&object)
      guard let id = JSONDictionary.string(object, "id") else { return nil }
      return ProjectShell(
        id: id,
        title: JSONDictionary.string(object, "title") ?? id,
        workspaceRoot: JSONDictionary.string(object, "workspaceRoot") ?? ""
      )
    }
  }

  public static func decodeThreads(_ value: Any?) -> [ThreadShell] {
    (value as? [Any] ?? []).compactMap { decodeThread($0) }
  }

  public static func decodeThread(_ value: Any) -> ThreadShell? {
    guard var object = value as? [String: Any] else { return nil }
    CompactWire.expandThread(&object)
    guard let id = JSONDictionary.string(object, "id") else { return nil }
    let latest = JSONDictionary.dict(object, "latestVisibleMessage")
    let lineage = JSONDictionary.dict(object, "lineage")
    return ThreadShell(
      id: id,
      projectId: JSONDictionary.string(object, "projectId") ?? "",
      title: JSONDictionary.string(object, "title") ?? "Untitled",
      status: JSONDictionary.string(object, "status") ?? "idle",
      pinnedAt: JSONDictionary.string(object, "pinnedAt"),
      snoozedUntil: JSONDictionary.string(object, "snoozedUntil"),
      archivedAt: JSONDictionary.string(object, "archivedAt"),
      settledAt: JSONDictionary.string(object, "settledAt"),
      latestVisibleMessage: latest.flatMap { JSONDictionary.string($0, "text") },
      activeRunId: JSONDictionary.string(object, "activeRunId"),
      worktreePath: JSONDictionary.string(object, "worktreePath"),
      parentThreadId: lineage.flatMap { JSONDictionary.string($0, "parentThreadId") },
      updatedAt: JSONDictionary.string(object, "updatedAt"),
      createdAt: JSONDictionary.string(object, "createdAt"),
      branch: JSONDictionary.string(object, "branch"),
      sideChat: JSONDictionary.bool(lineage ?? [:], "sideChat") ?? false,
      latestUserMessageAt: JSONDictionary.string(object, "latestUserMessageAt"),
      linkedPullRequests: decodeLinkedPullRequests(object["pullRequests"]),
      lastError: JSONDictionary.string(object, "lastError"),
      pendingRuntimeRequest: JSONDictionary.dict(object, "pendingRuntimeRequest").flatMap {
        PendingRuntimeRequest.decode($0)
      }
    )
  }

  public static func decodeLinkedPullRequests(_ value: Any?) -> [PullRequestRow] {
    (value as? [Any] ?? []).compactMap { item in
      guard let row = item as? [String: Any] else { return nil }
      let number = JSONDictionary.int(row, "number") ?? 0
      let snapshot = JSONDictionary.dict(row, "snapshot") ?? [:]
      let repository = JSONDictionary.string(row, "repository") ?? ""
      return PullRequestRow(
        id: "\(repository)#\(number)",
        title: JSONDictionary.string(snapshot, "title") ?? JSONDictionary.string(row, "title") ?? "Pull request #\(number)",
        number: number,
        repository: repository,
        author: JSONDictionary.string(snapshot, "author") ?? "",
        status: JSONDictionary.string(snapshot, "state") ?? JSONDictionary.string(row, "source") ?? "",
        updatedAt: JSONDictionary.string(row, "linkedAt") ?? ""
      )
    }
  }
}

public enum ThreadDecoder {
  public static func decodeProjection(_ value: Any, snapshotSequence: Int = 0) -> ThreadProjection {
    let object = value as? [String: Any] ?? [:]
    let thread = JSONDictionary.dict(object, "thread") ?? [:]
    let messages = (JSONDictionary.array(object, "messages") ?? []).compactMap { item -> ConversationMessage? in
      guard let row = item as? [String: Any], let id = JSONDictionary.string(row, "id") else { return nil }
      return ConversationMessage(
        id: id,
        role: JSONDictionary.string(row, "role") ?? "assistant",
        text: JSONDictionary.string(row, "text") ?? "",
        streaming: JSONDictionary.bool(row, "streaming") ?? false,
        createdAt: JSONDictionary.string(row, "createdAt")
      )
    }
    let subagents = ShellDecoder.decodeThreads(object["subagents"])
    let rows = decodeRows(object, messages: messages)
    let model = JSONDictionary.dict(thread, "modelSelection")
    let rawModel = JSONDictionary.string(model ?? [:], "model")
      ?? JSONDictionary.string(thread, "providerInstanceId")
      ?? "Showcase"
    let modelLabel = rawModel == rawModel.lowercased() ? rawModel.capitalized : rawModel
    let runs = (JSONDictionary.array(object, "runs") ?? []).compactMap { $0 as? [String: Any] }
    let activeRun = runs.last(where: { run in
      guard let status = JSONDictionary.string(run, "status") else { return false }
      return ThreadStreamReducer.isActiveRunStatus(status)
    })
    let lastRun = runs.last
    let status =
      activeRun.flatMap { JSONDictionary.string($0, "status") }
      ?? lastRun.flatMap { JSONDictionary.string($0, "status") }
      ?? JSONDictionary.string(thread, "status")
      ?? "idle"
    let activeRunId = activeRun.flatMap { JSONDictionary.string($0, "id") }
    let lastError =
      JSONDictionary.string(thread, "lastError")
      ?? lastRun.flatMap { JSONDictionary.string($0, "error") ?? JSONDictionary.string($0, "lastError") }
    let pendingRequest = decodePendingRequest(from: object, thread: thread)
    return ThreadProjection(
      threadId: JSONDictionary.string(thread, "id") ?? "",
      title: JSONDictionary.string(thread, "title") ?? "Thread",
      messages: messages,
      rows: rows,
      snapshotSequence: snapshotSequence,
      subagents: subagents,
      modelLabel: modelLabel,
      workedForLabel: WorkedFor.label(from: object),
      status: status,
      activeRunId: activeRunId,
      lastError: lastError,
      pendingRequest: pendingRequest
    )
  }

  private static func decodePendingRequest(from object: [String: Any], thread: [String: Any]) -> PendingRuntimeRequest? {
    let requests = (JSONDictionary.array(object, "runtimeRequests") ?? []).compactMap { $0 as? [String: Any] }
    let pendingObject =
      requests.last(where: { JSONDictionary.string($0, "status") == "pending" })
      ?? JSONDictionary.dict(thread, "pendingRuntimeRequest")
    guard let pendingObject, var decoded = PendingRuntimeRequest.decode(pendingObject) else {
      return nil
    }
    let items =
      (JSONDictionary.array(object, "visibleTurnItems") ?? JSONDictionary.array(object, "turnItems") ?? [])
      .compactMap { $0 as? [String: Any] }
    for wrapper in items.reversed() {
      let item = JSONDictionary.dict(wrapper, "item") ?? wrapper
      guard let type = JSONDictionary.string(item, "type"),
        type == "approval_request" || type == "user_input_request",
        JSONDictionary.string(item, "requestId") == decoded.id
      else { continue }
      decoded = decoded.enriched(fromTurnItem: item)
      break
    }
    return decoded
  }

  public static func decodeRows(_ object: [String: Any], messages: [ConversationMessage]) -> [TranscriptRow] {
    let items = JSONDictionary.array(object, "visibleTurnItems") ?? JSONDictionary.array(object, "turnItems") ?? []
    let decoded = items.compactMap { decodeRow($0) }.filter { $0.kind != "checkpoint" }
    if !decoded.isEmpty { return decoded }
    return messages.map { message in
      TranscriptRow(
        id: message.id,
        kind: message.role == "user" ? "user_message" : "assistant_message",
        title: message.role,
        body: message.text,
        detail: "",
        streaming: message.streaming,
        createdAt: message.createdAt
      )
    }
  }

  public static func decodeRow(_ value: Any) -> TranscriptRow? {
    guard let wrapper = value as? [String: Any] else { return nil }
    let item = JSONDictionary.dict(wrapper, "item") ?? wrapper
    let createdAt = JSONDictionary.string(item, "createdAt") ?? JSONDictionary.string(wrapper, "createdAt")
    guard var row = decodeRowBody(wrapper: wrapper, item: item) else { return nil }
    row.createdAt = createdAt
    return row
  }

  private static func decodeRowBody(wrapper: [String: Any], item: [String: Any]) -> TranscriptRow? {
    let type = JSONDictionary.string(item, "type") ?? JSONDictionary.string(wrapper, "type") ?? "notification"
    let id = JSONDictionary.string(item, "id") ?? JSONDictionary.string(wrapper, "id") ?? UUID().uuidString
    switch type {
    case "user_message":
      return TranscriptRow(
        id: id,
        kind: type,
        title: "You",
        body: JSONDictionary.string(item, "text") ?? "",
        detail: "",
        streaming: false
      )
    case "assistant_message":
      return TranscriptRow(
        id: id,
        kind: type,
        title: "Assistant",
        body: JSONDictionary.string(item, "text") ?? "",
        detail: "",
        streaming: JSONDictionary.bool(item, "streaming") ?? false
      )
    case "reasoning":
      return TranscriptRow(
        id: id,
        kind: type,
        title: "Thinking",
        body: JSONDictionary.string(item, "text") ?? "",
        detail: "",
        streaming: JSONDictionary.bool(item, "streaming") ?? false
      )
    case "command_execution":
      let input = JSONDictionary.string(item, "input") ?? "command"
      let output = JSONDictionary.string(item, "output") ?? ""
      let passed = firstMatch(output, pattern: #"(\d+)\s+passed"#)
      let title = input.localizedCaseInsensitiveContains("test") ? "Test" : "Run"
      return TranscriptRow(
        id: id,
        kind: type,
        title: title,
        body: JSONDictionary.string(item, "toolName") ?? (title == "Test" ? "execute" : input),
        detail: passed.map { "\($0) passed" }
          ?? JSONDictionary.int(item, "exitCode").map { "exit \($0)" }
          ?? (JSONDictionary.string(item, "status") ?? ""),
        streaming: false
      )
    case "file_change":
      let added = JSONDictionary.int(item, "additions") ?? 0
      let removed = JSONDictionary.int(item, "deletions") ?? 0
      let changes = (JSONDictionary.array(item, "changes") ?? []).compactMap { $0 as? [String: Any] }
      let operation = nonEmptyString(item, "operation")
      let title: String
      switch operation?.lowercased() {
      case "create": title = "Create"
      case "delete": title = "Delete"
      case "move": title = "Move"
      default: title = "Edit"
      }
      let target =
        nonEmptyString(item, "toolName")
        ?? nonEmptyString(item, "fileName")
        ?? changes.compactMap { nonEmptyString($0, "path") }.first
        ?? "edit"
      let detail: String
      if added == 0 && removed == 0 && changes.count > 1 {
        detail = "\(changes.count) files"
      } else {
        detail = removed == 0 ? "+\(added) lines" : "+\(added) −\(removed)"
      }
      return TranscriptRow(
        id: id,
        kind: type,
        title: title,
        body: target,
        detail: detail,
        streaming: false
      )
    case "file_search":
      let results = (JSONDictionary.array(item, "results") ?? []).compactMap { $0 as? [String: Any] }
      let count = results.count
      let pattern = nonEmptyString(item, "pattern")
      let firstFile = results.compactMap { nonEmptyString($0, "fileName") }.first
      let body = nonEmptyString(item, "toolName") ?? pattern ?? firstFile ?? "read"
      let detail = count == 1 ? "1 file" : (count > 1 ? "\(count) files" : (pattern == nil ? "files" : "search"))
      return TranscriptRow(
        id: id,
        kind: type,
        title: "Read",
        body: body,
        detail: detail,
        streaming: false
      )
    case "dynamic_tool":
      let toolName = nonEmptyString(item, "toolName")
      let viewedImagePath = nonEmptyString(item, "viewedImagePath")
      let inputSummary = summarizeToolInput(item["input"])
      let body = toolName ?? viewedImagePath ?? inputSummary ?? ""
      let detail =
        nonEmptyString(item, "status")
        ?? (toolName != nil ? viewedImagePath : nil)
        ?? ""
      return TranscriptRow(
        id: id,
        kind: type,
        title: "Tool call",
        body: body,
        detail: detail,
        streaming: JSONDictionary.bool(item, "streaming") ?? false
      )
    case "todo_list":
      let steps = (JSONDictionary.array(item, "steps") ?? []).compactMap { $0 as? [String: Any] }
      let lines = steps.compactMap { step -> String? in
        guard let text = nonEmptyString(step, "text") else { return nil }
        let status = JSONDictionary.string(step, "status") ?? "pending"
        return status == "completed" ? "- [x] \(text)" : "- [ ] \(text)"
      }
      let completed = steps.filter { JSONDictionary.string($0, "status") == "completed" }.count
      let body = lines.isEmpty ? (nonEmptyString(item, "explanation") ?? "") : lines.joined(separator: "\n")
      let detail = steps.isEmpty ? (JSONDictionary.string(item, "status") ?? "") : "\(completed)/\(steps.count) done"
      return TranscriptRow(
        id: id,
        kind: type,
        title: "To-do list",
        body: body,
        detail: detail,
        streaming: JSONDictionary.bool(item, "streaming") ?? false
      )
    default:
      let text =
        nonEmptyString(item, "text")
        ?? nonEmptyString(item, "markdown")
        ?? nonEmptyString(item, "prompt")
        ?? nonEmptyString(item, "message")
        ?? nonEmptyString(item, "summary")
        ?? ""
      return TranscriptRow(
        id: id,
        kind: type,
        title: type.replacingOccurrences(of: "_", with: " "),
        body: text,
        detail: JSONDictionary.string(item, "status") ?? "",
        streaming: JSONDictionary.bool(item, "streaming") ?? false
      )
    }
  }

  private static func nonEmptyString(_ object: [String: Any], _ key: String) -> String? {
    guard let value = JSONDictionary.string(object, key) else { return nil }
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty ? nil : trimmed
  }

  private static func summarizeToolInput(_ value: Any?) -> String? {
    guard let input = value as? [String: Any] else { return nil }
    for key in ["path", "filePath", "fileName", "query", "pattern", "command", "url"] {
      if let summary = nonEmptyString(input, key) { return summary }
    }
    return nil
  }

  private static func firstMatch(_ text: String, pattern: String) -> String? {
    guard let regex = try? NSRegularExpression(pattern: pattern) else { return nil }
    let range = NSRange(text.startIndex..<text.endIndex, in: text)
    guard let match = regex.firstMatch(in: text, range: range), match.numberOfRanges > 1,
      let captured = Range(match.range(at: 1), in: text)
    else { return nil }
    return String(text[captured])
  }
}

public enum FileDecoder {
  public static func listEntriesPayload(cwd: String, directory: String) -> [String: Any] {
    ["cwd": cwd, "directoryPath": directory]
  }

  public static func isDirectChild(_ path: String, of directory: String) -> Bool {
    if directory.isEmpty { return !path.contains("/") }
    let prefix = directory.hasSuffix("/") ? directory : directory + "/"
    guard path.hasPrefix(prefix) else { return false }
    return !path.dropFirst(prefix.count).contains("/")
  }

  public static func entries(from value: Any) -> [FileEntry] {
    let object = value as? [String: Any] ?? [:]
    let rows = JSONDictionary.array(object, "entries") ?? (value as? [Any] ?? [])
    return rows.compactMap { item in
      guard let row = item as? [String: Any] else { return nil }
      let path = JSONDictionary.string(row, "path") ?? JSONDictionary.string(row, "fullPath") ?? ""
      if path.isEmpty { return nil }
      return FileEntry(
        name: path.split(separator: "/").last.map(String.init) ?? path,
        path: path,
        isDirectory: JSONDictionary.string(row, "kind") == "directory"
      )
    }
    .sorted { lhs, rhs in
      if lhs.isDirectory != rhs.isDirectory { return lhs.isDirectory && !rhs.isDirectory }
      return lhs.name.localizedCaseInsensitiveCompare(rhs.name) == .orderedAscending
    }
  }

  public static func relativePath(_ path: String, cwd: String) -> String {
    if path.hasPrefix(cwd) {
      return String(path.dropFirst(cwd.count)).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    }
    return path
  }
}

public enum ListDecoder {
  public static func providers(from value: Any) -> [ProviderRow] {
    let object = value as? [String: Any] ?? [:]
    let raw = JSONDictionary.array(object, "providers")
      ?? JSONDictionary.array(object, "providerInstances")
      ?? (value as? [Any] ?? [])
    return raw.compactMap { item in
      guard let row = item as? [String: Any] else { return nil }
      let id = JSONDictionary.string(row, "instanceId")
        ?? JSONDictionary.string(row, "id")
        ?? JSONDictionary.string(row, "driver")
        ?? ""
      if id.isEmpty { return nil }
      let name = JSONDictionary.string(row, "displayName")
        ?? JSONDictionary.string(row, "name")
        ?? id
      let status = JSONDictionary.string(row, "status")
        ?? JSONDictionary.string(row, "availability")
        ?? ""
      let ready = status.isEmpty || ["ready", "available", "authenticated"].contains(status.lowercased())
      let models = JSONDictionary.array(row, "models") ?? []
      let firstModel = (models.first as? [String: Any]).flatMap { JSONDictionary.string($0, "id") }
        ?? JSONDictionary.string(row, "model")
        ?? id
      return ProviderRow(
        id: id,
        name: name,
        detail: status.isEmpty ? (JSONDictionary.string(row, "driver") ?? name) : status,
        ready: ready,
        model: firstModel
      )
    }
  }

  public static func pullRequests(from value: Any) -> [PullRequestRow] {
    let object = value as? [String: Any] ?? [:]
    let entries = JSONDictionary.array(object, "entries") ?? (value as? [Any] ?? [])
    return entries.compactMap { item in
      guard let row = item as? [String: Any] else { return nil }
      let number = JSONDictionary.int(row, "number") ?? 0
      let repo = JSONDictionary.string(row, "repository")
        ?? JSONDictionary.string(row, "repo")
        ?? ""
      let title = JSONDictionary.string(row, "title") ?? "Pull request"
      return PullRequestRow(
        id: "\(repo)#\(number)",
        title: title,
        number: number,
        repository: repo,
        author: JSONDictionary.string(row, "author") ?? JSONDictionary.string(JSONDictionary.dict(row, "author") ?? [:], "login") ?? "",
        status: JSONDictionary.string(row, "status") ?? JSONDictionary.string(row, "state") ?? "",
        updatedAt: JSONDictionary.string(row, "updatedAt") ?? "",
        projectId: JSONDictionary.string(row, "projectId") ?? "",
        host: JSONDictionary.string(row, "host")
      )
    }
  }

  public static func issues(from value: Any) -> [IssueRow] {
    let object = value as? [String: Any] ?? [:]
    let entries = JSONDictionary.array(object, "entries") ?? (value as? [Any] ?? [])
    return entries.compactMap { item in
      guard let row = item as? [String: Any] else { return nil }
      let key = JSONDictionary.string(row, "key")
      let rawDisplayKey = JSONDictionary.string(row, "displayKey")
      let number =
        JSONDictionary.int(row, "number")
        ?? JSONDictionary.string(row, "number").flatMap(parseIssueNumber)
        ?? JSONDictionary.int(row, "issueNumber")
        ?? key.flatMap(parseIssueNumber)
        ?? rawDisplayKey.flatMap(parseIssueNumber)
        ?? 0
      let id: String
      if let explicit = JSONDictionary.string(row, "id"), !explicit.isEmpty {
        id = explicit
      } else if let url = JSONDictionary.string(row, "url"), !url.isEmpty {
        id = url
      } else if let key, !key.isEmpty {
        let prefix = [
          JSONDictionary.string(row, "tracker"),
          JSONDictionary.string(row, "scope"),
        ].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ":")
        id = prefix.isEmpty ? key : "\(prefix)#\(key)"
      } else {
        id = "\(number)"
      }
      let displayKey =
        rawDisplayKey
        ?? key.map { $0.hasPrefix("#") || $0.contains("-") ? $0 : "#\($0)" }
        ?? (number > 0 ? "#\(number)" : "")
      return IssueRow(
        id: id,
        title: JSONDictionary.string(row, "title") ?? "Issue",
        number: number,
        displayKey: displayKey,
        author: JSONDictionary.string(row, "author")
          ?? JSONDictionary.string(JSONDictionary.dict(row, "author") ?? [:], "login")
          ?? "",
        updatedAt: JSONDictionary.string(row, "updatedAt") ?? "",
        projectId: JSONDictionary.string(row, "projectId") ?? "",
        tracker: JSONDictionary.string(row, "tracker") ?? "github",
        host: JSONDictionary.string(row, "host"),
        scope: JSONDictionary.string(row, "scope") ?? "",
        key: key ?? (number > 0 ? "\(number)" : ""),
        status: JSONDictionary.string(JSONDictionary.dict(row, "state") ?? [:], "name")
          ?? JSONDictionary.string(row, "state")
          ?? ""
      )
    }
  }

  private static func parseIssueNumber(_ raw: String) -> Int? {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { return nil }
    let unprefixed = trimmed.hasPrefix("#") ? String(trimmed.dropFirst()) : trimmed
    if let direct = Int(unprefixed) { return direct }
    if let suffix = unprefixed.split(separator: "-").last, let trailing = Int(suffix) {
      return trailing
    }
    return nil
  }
}

public enum ThreadStreamReducer {
  public static let activeRunStatuses: Set<String> = ["preparing", "starting", "running", "waiting"]

  public static func isActiveRunStatus(_ status: String) -> Bool {
    activeRunStatuses.contains(status)
  }

  public enum DeltaResult: Sendable {
    case applied(ThreadProjection)
    case ignored
    case needsResync
  }

  /// Applies an `OrchestrationV2ThreadTextDelta` item. Returns `nil` when the base record is missing
  /// or its UTF-16 length does not match `offset`, so callers keep existing state until resync.
  public static func applyTextDelta(_ delta: [String: Any], to projection: ThreadProjection?) -> ThreadProjection? {
    switch applyTextDeltaDetailed(delta, to: projection) {
    case .applied(let next): return next
    case .ignored, .needsResync: return nil
    }
  }

  private static func mergeDelta(
    current: String,
    offset: Int,
    chunk: String,
    done: Bool
  ) -> (updated: String, changed: Bool)? {
    let currentUTF16 = current.utf16
    let currentLen = currentUTF16.count
    if offset == currentLen {
      return (current + chunk, !chunk.isEmpty || done)
    }
    if offset < currentLen, offset >= 0 {
      let overlapUnits = currentLen - offset
      let chunkUTF16 = chunk.utf16
      guard let currentStart = currentUTF16.index(currentUTF16.startIndex, offsetBy: offset, limitedBy: currentUTF16.endIndex),
        let chunkOverlapEnd = chunkUTF16.index(chunkUTF16.startIndex, offsetBy: min(overlapUnits, chunkUTF16.count), limitedBy: chunkUTF16.endIndex)
      else { return nil }
      // Only trust an overlapping chunk when its prefix matches what we already hold.
      guard currentUTF16[currentStart...].prefix(min(overlapUnits, chunkUTF16.count)).elementsEqual(chunkUTF16[..<chunkOverlapEnd]) else {
        return nil
      }
      if offset + chunkUTF16.count > currentLen {
        let tail = String(chunkUTF16[chunkOverlapEnd...]) ?? ""
        return (current + tail, true)
      }
      return done ? (current, true) : (current, false)
    }
    return nil
  }

  public static func applyTextDeltaDetailed(_ delta: [String: Any], to projection: ThreadProjection?) -> DeltaResult {
    guard var next = projection,
      let target = JSONDictionary.string(delta, "target"),
      let id = JSONDictionary.string(delta, "id"),
      let offset = JSONDictionary.int(delta, "offset"),
      let chunk = JSONDictionary.string(delta, "chunk")
    else { return .ignored }
    let done = JSONDictionary.bool(delta, "done") ?? false

    switch target {
    case "message":
      guard let index = next.messages.lastIndex(where: { $0.id == id }) else {
        return .needsResync
      }
      var message = next.messages[index]
      guard let merged = mergeDelta(current: message.text, offset: offset, chunk: chunk, done: done) else {
        return .needsResync
      }
      if !merged.changed && !done { return .ignored }
      message.text = merged.updated
      if done { message.streaming = false }
      next.messages[index] = message
      let mirrorId = JSONDictionary.string(delta, "mirrorItemId")
      let rowId = mirrorId ?? id
      let rowIndex =
        next.rows.lastIndex(where: { $0.id == rowId })
        ?? (mirrorId != nil ? next.rows.lastIndex(where: { $0.id == id }) : nil)
      if let rowIndex {
        next.rows[rowIndex].body = message.text
        if done {
          next.rows[rowIndex].streaming = false
        }
      } else if !message.text.isEmpty {
        next.rows.append(
          TranscriptRow(
            id: rowId,
            kind: message.role == "user" ? "user_message" : "assistant_message",
            title: message.role == "user" ? "You" : "Assistant",
            body: message.text,
            detail: "",
            streaming: message.streaming,
            createdAt: message.createdAt
          )
        )
      }
      return .applied(next)

    case "turn-item":
      guard let rowIndex = next.rows.lastIndex(where: { $0.id == id }) else {
        return .needsResync
      }
      guard let merged = mergeDelta(current: next.rows[rowIndex].body, offset: offset, chunk: chunk, done: done) else {
        return .needsResync
      }
      if !merged.changed && !done { return .ignored }
      next.rows[rowIndex].body = merged.updated
      next.rows[rowIndex].streaming = !done
      return .applied(next)

    case "plan":
      let mirrorId = JSONDictionary.string(delta, "mirrorItemId")
      let rowId = mirrorId ?? id
      guard
        let rowIndex =
          next.rows.lastIndex(where: { $0.id == rowId })
          ?? (mirrorId != nil ? next.rows.lastIndex(where: { $0.id == id }) : nil)
      else {
        return .needsResync
      }
      guard let merged = mergeDelta(current: next.rows[rowIndex].body, offset: offset, chunk: chunk, done: done) else {
        return .needsResync
      }
      if !merged.changed && !done { return .ignored }
      next.rows[rowIndex].body = merged.updated
      next.rows[rowIndex].streaming = !done
      return .applied(next)

    default:
      return .ignored
    }
  }

  public static func applyEvent(
    _ event: [String: Any],
    to current: ThreadProjection?,
    pendingDetailsByRequestId: [String: [String: Any]] = [:]
  ) -> ThreadProjection? {
    guard var next = current else { return nil }
    let type = JSONDictionary.string(event, "type") ?? ""
    let payload = JSONDictionary.dict(event, "payload") ?? event

    switch type {
    case "message.updated":
      applyMessagePayload(payload, to: &next)

    case "turn-item.updated":
      let item = JSONDictionary.dict(payload, "item") ?? payload
      if let row = ThreadDecoder.decodeRow(payload), row.kind != "checkpoint" {
        if let index = next.rows.firstIndex(where: { $0.id == row.id }) {
          next.rows[index] = row
        } else {
          next.rows.append(row)
        }
      }
      if let itemType = JSONDictionary.string(item, "type"),
        itemType == "approval_request" || itemType == "user_input_request",
        let requestId = JSONDictionary.string(item, "requestId"),
        let existing = next.pendingRequest,
        existing.id == requestId
      {
        next.pendingRequest = existing.enriched(fromTurnItem: item)
      }

    case "run.created", "run.updated":
      if let status = JSONDictionary.string(payload, "status") {
        next.status = status
        if isActiveRunStatus(status) {
          if let runId = JSONDictionary.string(payload, "id") {
            next.activeRunId = runId
          }
          if JSONDictionary.string(payload, "error") == nil && JSONDictionary.string(payload, "lastError") == nil {
            next.lastError = nil
          }
        } else if let runId = JSONDictionary.string(payload, "id"), next.activeRunId == runId {
          next.activeRunId = nil
        }
      }
      if let error = JSONDictionary.string(payload, "error") ?? JSONDictionary.string(payload, "lastError") {
        next.lastError = error
      }

    case "runtime-request.updated":
      guard let id = JSONDictionary.string(payload, "id") else { return next }
      let status = JSONDictionary.string(payload, "status") ?? "pending"
      if status == "pending" {
        if var request = PendingRuntimeRequest.decode(payload) {
          if let item = pendingDetailsByRequestId[id] {
            request = request.enriched(fromTurnItem: item)
          }
          next.pendingRequest = request
        }
      } else if next.pendingRequest?.id == id {
        next.pendingRequest = nil
      }

    default:
      if type.hasPrefix("thread.") {
        if let title = JSONDictionary.string(payload, "title") {
          next.title = title
        }
        if let model = JSONDictionary.dict(payload, "modelSelection"),
          let rawModel = JSONDictionary.string(model, "model")
        {
          next.modelLabel = rawModel == rawModel.lowercased() ? rawModel.capitalized : rawModel
        }
        if payload["lastError"] != nil {
          next.lastError = JSONDictionary.string(payload, "lastError")
        }
      } else if type.contains("message") {
        applyMessagePayload(payload, to: &next)
      }
    }

    return next
  }

  public static func applyThreadPatch(_ patch: [String: Any], to thread: inout ThreadShell) {
    if let title = JSONDictionary.string(patch, "title") { thread.title = title }
    if let status = JSONDictionary.string(patch, "status") { thread.status = status }
    applyOptionalString(patch, key: "activeRunId", to: &thread.activeRunId)
    applyOptionalString(patch, key: "lastError", to: &thread.lastError)
    applyOptionalString(patch, key: "pinnedAt", to: &thread.pinnedAt)
    applyOptionalString(patch, key: "snoozedUntil", to: &thread.snoozedUntil)
    applyOptionalString(patch, key: "archivedAt", to: &thread.archivedAt)
    applyOptionalString(patch, key: "settledAt", to: &thread.settledAt)
    applyOptionalString(patch, key: "updatedAt", to: &thread.updatedAt)
    applyOptionalString(patch, key: "latestUserMessageAt", to: &thread.latestUserMessageAt)
    applyOptionalString(patch, key: "branch", to: &thread.branch)
    applyOptionalString(patch, key: "worktreePath", to: &thread.worktreePath)
    if let latest = patch["latestVisibleMessage"] {
      if let dict = latest as? [String: Any] {
        thread.latestVisibleMessage = JSONDictionary.string(dict, "text")
      } else if latest is NSNull {
        thread.latestVisibleMessage = nil
      }
    }
    if let pending = patch["pendingRuntimeRequest"] {
      if let dict = pending as? [String: Any] {
        thread.pendingRuntimeRequest = PendingRuntimeRequest.decode(dict)
      } else if pending is NSNull {
        thread.pendingRuntimeRequest = nil
      }
    }
  }

  private static func applyMessagePayload(_ payload: [String: Any], to next: inout ThreadProjection) {
    guard let id = JSONDictionary.string(payload, "id") ?? JSONDictionary.string(payload, "messageId") else {
      return
    }
    let incomingText = JSONDictionary.string(payload, "text")
    let streaming = JSONDictionary.bool(payload, "streaming") ?? false
    let role = JSONDictionary.string(payload, "role") ?? "assistant"
    let createdAt = JSONDictionary.string(payload, "createdAt")

    if let index = next.messages.firstIndex(where: { $0.id == id }) {
      var existing = next.messages[index]
      if let incomingText, !incomingText.isEmpty || existing.text.isEmpty {
        existing.text = incomingText
      }
      existing.streaming = streaming
      if let createdAt { existing.createdAt = createdAt }
      next.messages[index] = existing
      let rowKind = existing.role == "user" ? "user_message" : "assistant_message"
      if let rowIndex = next.rows.firstIndex(where: { $0.id == id }) {
        next.rows[rowIndex].kind = rowKind
        next.rows[rowIndex].body = existing.text
        next.rows[rowIndex].streaming = existing.streaming
        if let createdAt { next.rows[rowIndex].createdAt = createdAt }
      } else if !existing.text.isEmpty || existing.streaming {
        next.rows.append(
          TranscriptRow(
            id: id,
            kind: rowKind,
            title: existing.role == "user" ? "You" : "Assistant",
            body: existing.text,
            detail: "",
            streaming: existing.streaming,
            createdAt: existing.createdAt
          )
        )
      }
      return
    }

    let text = incomingText ?? ""
    guard !text.isEmpty || streaming else { return }
    let message = ConversationMessage(
      id: id,
      role: role,
      text: text,
      streaming: streaming,
      createdAt: createdAt
    )
    next.messages.append(message)
    let rowKind = role == "user" ? "user_message" : "assistant_message"
    if let index = next.rows.firstIndex(where: { $0.id == id }) {
      next.rows[index].kind = rowKind
      next.rows[index].body = text
      next.rows[index].streaming = streaming
      if let createdAt { next.rows[index].createdAt = createdAt }
    } else {
      next.rows.append(
        TranscriptRow(
          id: id,
          kind: rowKind,
          title: role == "user" ? "You" : "Assistant",
          body: text,
          detail: "",
          streaming: streaming,
          createdAt: createdAt
        )
      )
    }
  }

  private static func applyOptionalString(_ patch: [String: Any], key: String, to target: inout String?) {
    guard let raw = patch[key] else { return }
    target = raw as? String
  }
}
