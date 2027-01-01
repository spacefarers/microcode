import MicrocodeCore
import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

private func isThreadActive(_ thread: ThreadShell?) -> Bool {
  guard let thread else { return false }
  return thread.activeRunId != nil
    || ["preparing", "queued", "starting", "running"].contains(thread.status)
}

public struct ChatWorkspaceView: View {
  @Bindable var client: MicrocodeClient
  var showsHeader: Bool
  var compact: Bool
  @Environment(\.consolePalette) private var palette

  public init(client: MicrocodeClient, showsHeader: Bool = true, compact: Bool = false) {
    self.client = client
    self.showsHeader = showsHeader
    self.compact = compact
  }

  @State private var expandedWorkFoldIDs: Set<String> = []
  @State private var measuredWidth: CGFloat = 0

  private var isCompact: Bool {
    compact || (measuredWidth > 0 && measuredWidth < 480)
  }

  public var body: some View {
    VStack(spacing: 0) {
      if showsHeader {
        header
        Rectangle().fill(palette.hairline).frame(height: 1)
      }
      if client.selectedThreadId == nil {
        newThreadHero
      } else {
        Group {
          if client.projection == nil {
            loadingThread
          } else {
            transcript
          }
        }
        .composerBottomDock(
          client: client,
          compact: isCompact,
          horizontalPadding: isCompact ? 12 : 28,
          maxWidth: 760
        )
      }
    }
    .onGeometryChange(for: CGFloat.self) { proxy in
      proxy.size.width
    } action: { width in
      if abs(width - measuredWidth) > 1 { measuredWidth = width }
    }
    .background(palette.canvas)
    .duoClearSideBar()
  }

  private var isMainChatWithComposer: Bool {
    client.selectedThreadId != nil
  }

  private var header: some View {
    HStack(spacing: 8) {
      let project = projectTitle
      if !project.isEmpty {
        Text(String(project.prefix(2)).uppercased())
          .font(ConsoleFont.mono(9, weight: .semibold))
          .foregroundStyle(palette.ember)
        Text(project)
          .foregroundStyle(palette.textMuted)
          .lineLimit(1)
          .layoutPriority(-1)
        Text("/")
          .foregroundStyle(palette.textMuted)
      }
      Text(client.projection?.title ?? client.selectedThread?.title ?? "New thread")
        .font(ConsoleFont.sans(13, weight: .medium))
        .lineLimit(1)
        .truncationMode(.tail)
      Spacer(minLength: 8)
      if isThreadActive(client.selectedThread), !isMainChatWithComposer {
        Button("Stop") { Task { await client.stopSelected() } }
          .buttonStyle(.plain)
          .font(ConsoleFont.sans(12, weight: .medium))
          .foregroundStyle(palette.ember)
          .fixedSize()
      }
    }
    .font(ConsoleFont.sans(13))
    .padding(.horizontal, isCompact ? 12 : 16)
    .frame(height: 38)
  }

  private var projectTitle: String {
    let id = client.selectedThread?.projectId ?? client.selectedProjectId
    return client.shell.projects.first(where: { $0.id == id })?.title ?? client.shell.projects.first?.title ?? ""
  }

  private var branchLabel: String {
    if let ref = client.gitStatus.refName, !ref.isEmpty { return ref }
    if let path = client.selectedThread?.worktreePath, !path.isEmpty {
      return path.split(separator: "/").last.map(String.init) ?? path
    }
    return "branch"
  }

  private var newThreadHero: some View {
    VStack(spacing: 22) {
      Spacer()
      Text(projectTitle.isEmpty ? "What should we build?" : "What should we build in \(projectTitle)?")
        .font(ConsoleFont.sans(28, weight: .semibold))
        .multilineTextAlignment(.center)
      VStack(spacing: 8) {
        if let error = client.lastError, !error.isEmpty {
          ComposerErrorBanner(message: error) {
            client.lastError = nil
          }
        }
        ComposerBar(client: client, compact: isCompact, hero: true)
      }
      .frame(maxWidth: 640)
      HStack(spacing: 18) {
        Label("Current checkout", systemImage: "folder")
        Label(branchLabel, systemImage: "arrow.triangle.branch")
        Label("Full access", systemImage: "lock.open")
      }
      .font(ConsoleFont.sans(12))
      .foregroundStyle(palette.textMuted)
      Spacer()
    }
    .padding(24)
  }

  private var loadingThread: some View {
    VStack(spacing: 10) {
      Spacer()
      ProgressView()
        .controlSize(.small)
      Text("Loading thread…")
        .font(ConsoleFont.sans(13))
        .foregroundStyle(palette.textMuted)
      Spacer()
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  private var transcript: some View {
    ScrollViewReader { proxy in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 14) {
          ForEach(transcriptSegments) { segment in
            switch segment {
            case .row(let row):
              TranscriptRowView(row: row, compact: isCompact).id(row.id)
            case .workFold(let id, let label, let rows, let isLast):
              workFoldView(id: id, label: label, rows: rows, isLast: isLast)
            }
          }
          Color.clear
            .frame(height: 1)
            .id("transcript-bottom")
        }
        .padding(.horizontal, isCompact ? 12 : 28)
        .padding(.top, 16)
        .padding(.bottom, 26)
        .frame(maxWidth: 760, alignment: .leading)
      }
      .onChange(of: client.projection?.rows.count) { _, _ in
        proxy.scrollTo("transcript-bottom", anchor: .bottom)
      }
    }
    .frame(maxWidth: .infinity)
  }

  private var transcriptSegments: [TranscriptSegment] {
    TranscriptTimeline.segments(
      from: client.projection?.rows ?? [],
      workedForLabel: client.projection?.workedForLabel ?? ""
    )
  }

  @ViewBuilder
  private func workFoldView(id: String, label: String, rows: [TranscriptRow], isLast: Bool) -> some View {
    let streaming = rows.contains(where: \.streaming)
    let isExpanded = expandedWorkFoldIDs.contains(id) || streaming
    VStack(alignment: .leading, spacing: 8) {
      Button {
        if expandedWorkFoldIDs.contains(id) {
          expandedWorkFoldIDs.remove(id)
        } else {
          expandedWorkFoldIDs.insert(id)
        }
      } label: {
        HStack(spacing: 5) {
          Text(label)
          Image(systemName: isExpanded ? "chevron.down" : "chevron.right")
            .font(.system(size: 10, weight: .semibold))
        }
        .font(ConsoleFont.sans(12, weight: .medium))
        .foregroundStyle(palette.textMuted)
        .padding(.vertical, 2)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .id(isLast ? "worked-for" : id)
      .accessibilityValue(isExpanded ? "Expanded" : "Collapsed")
      if isExpanded {
        groupsView(TranscriptGroup.groups(from: rows))
      }
    }
  }

  @ViewBuilder
  private func groupsView(_ groups: [TranscriptGroup]) -> some View {
    ForEach(groups) { group in
      switch group {
      case .row(let row):
        TranscriptRowView(row: row, compact: isCompact).id(row.id)
      case .tools(let rows):
        ToolTable(rows: rows, compact: isCompact).id(rows.first?.id ?? "tools")
      }
    }
  }
}

enum TranscriptSegment: Identifiable {
  case row(TranscriptRow)
  case workFold(id: String, label: String, rows: [TranscriptRow], isLast: Bool)

  var id: String {
    switch self {
    case .row(let row): return row.id
    case .workFold(let id, _, _, _): return id
    }
  }
}

// Groups consecutive non-user/non-assistant rows in place so multi-turn chats keep strict chronological order.
enum TranscriptTimeline {
  static func segments(from rows: [TranscriptRow], workedForLabel: String) -> [TranscriptSegment] {
    enum Draft {
      case row(TranscriptRow)
      case work([TranscriptRow])
    }

    var drafts: [Draft] = []
    var workBuffer: [TranscriptRow] = []

    func flushWork() {
      if !workBuffer.isEmpty {
        drafts.append(.work(workBuffer))
        workBuffer.removeAll(keepingCapacity: true)
      }
    }

    for row in rows {
      if row.kind == "assistant_message",
        !row.streaming,
        row.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      {
        continue
      }
      if row.kind == "user_message" || row.kind == "assistant_message" {
        flushWork()
        drafts.append(.row(row))
      } else {
        workBuffer.append(row)
      }
    }
    flushWork()

    let lastWorkIndex = drafts.lastIndex { draft in
      if case .work = draft { return true }
      return false
    }

    return drafts.enumerated().map { index, draft in
      switch draft {
      case .row(let row):
        return .row(row)
      case .work(let workRows):
        let isLast = index == lastWorkIndex
        let id = "work-\(workRows.first?.id ?? "\(index)")"
        let label: String
        if isLast, !workedForLabel.isEmpty {
          label = workedForLabel
        } else {
          label = workRows.count == 1 ? "Worked · 1 step" : "Worked · \(workRows.count) steps"
        }
        return .workFold(id: id, label: label, rows: workRows, isLast: isLast)
      }
    }
  }
}

enum TranscriptGroup: Identifiable {
  case row(TranscriptRow)
  case tools([TranscriptRow])

  var id: String {
    switch self {
    case .row(let row): return row.id
    case .tools(let rows): return rows.first?.id ?? "tools"
    }
  }

  static func groups(from rows: [TranscriptRow]) -> [TranscriptGroup] {
    var groups: [TranscriptGroup] = []
    var tools: [TranscriptRow] = []
    func flush() {
      if !tools.isEmpty {
        groups.append(.tools(tools))
        tools = []
      }
    }
    for row in rows {
      if TranscriptGrouping.toolKinds.contains(row.kind) {
        tools.append(row)
      } else {
        flush()
        groups.append(.row(row))
      }
    }
    flush()
    return groups
  }
}

struct ToolTable: View {
  let rows: [TranscriptRow]
  var compact: Bool = false
  @Environment(\.consolePalette) private var palette

  var body: some View {
    VStack(alignment: .leading, spacing: compact ? 8 : 6) {
      if !compact {
        HStack(spacing: 12) {
          Text("STEP").frame(width: 64, alignment: .leading)
          Text("TOOL").frame(maxWidth: .infinity, alignment: .leading)
          Text("RESULT").frame(width: 88, alignment: .trailing)
        }
        .font(ConsoleFont.mono(10, weight: .medium))
        .foregroundStyle(palette.textMuted)
        Rectangle().fill(palette.hairline).frame(height: 1)
      }
      ForEach(rows) { row in
        ToolTableRow(row: row, compact: compact)
      }
    }
  }
}

struct AssistantMessageView: View {
  let text: String
  var compact: Bool = false
  @Environment(\.consolePalette) private var palette
  @State private var hovering = false

  var body: some View {
    HStack(alignment: .top, spacing: 8) {
      MarkdownLite(text: text, compact: compact)
      Spacer(minLength: 0)
      Button {
        copyText(text)
      } label: {
        Image(systemName: "doc.on.doc")
          .font(.system(size: 11))
          .foregroundStyle(palette.textMuted)
          .padding(4)
          .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .opacity(hovering ? 1 : 0.35)
      .accessibilityLabel("Copy message")
      .help("Copy")
    }
    .onHover { hovering = $0 }
  }
}

private struct ReasoningRowView: View {
  let row: TranscriptRow
  var compact: Bool = false
  @Environment(\.consolePalette) private var palette
  @State private var expanded = false

  var body: some View {
    let title = row.title.isEmpty ? "Thinking" : row.title
    let hasBody = !row.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    VStack(alignment: .leading, spacing: 6) {
      if hasBody {
        Button {
          expanded.toggle()
        } label: {
          HStack(spacing: 6) {
            Image(systemName: expanded ? "chevron.down" : "chevron.right")
              .font(.system(size: 9.5, weight: .semibold))
              .foregroundStyle(palette.textMuted.opacity(0.75))
            Text(title)
              .font(ConsoleFont.sans(12, weight: .medium))
              .foregroundStyle(palette.textMuted)
              .fixedSize()
            if !expanded, let preview = previewLine {
              Text(preview)
                .font(ConsoleFont.sans(12))
                .foregroundStyle(palette.textMuted.opacity(0.7))
                .lineLimit(1)
                .truncationMode(.tail)
            }
            Spacer(minLength: 0)
          }
          .padding(.vertical, 2)
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityValue(expanded ? "Expanded" : "Collapsed")
      } else {
        Text(title)
          .font(ConsoleFont.sans(12, weight: .medium))
          .foregroundStyle(palette.textMuted)
      }
      if expanded, hasBody {
        MarkdownLite(text: row.body, compact: compact, bodyFontSize: 12.5)
          .foregroundStyle(palette.textMuted)
          .padding(.leading, 10)
          .overlay(alignment: .leading) {
            Rectangle()
              .fill(palette.hairlineStrong)
              .frame(width: 2)
          }
      }
    }
  }

  private var previewLine: String? {
    let lines = row.body
      .split(separator: "\n")
      .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
      .filter { !$0.isEmpty }
    let candidates = row.streaming ? Array(lines.reversed()) : lines
    for line in candidates {
      let text = Self.stripInlineMarkdown(line)
      if !text.isEmpty { return text }
    }
    return nil
  }

  private static func stripInlineMarkdown(_ raw: String) -> String {
    var text = String(raw.drop(while: { $0 == "#" || $0 == ">" || $0 == " " || $0 == "\t" }))
    text = text.replacingOccurrences(of: "**", with: "")
    text = text.replacingOccurrences(of: "`", with: "")
    text = text.replacingOccurrences(
      of: #"(?<!\w)__(?=\S)(.+?)(?<=\S)__(?!\w)"#,
      with: "$1",
      options: .regularExpression
    )
    text = text.replacingOccurrences(
      of: #"(?<!\*)\*(?=\S)(.+?)(?<=\S)\*(?!\*)"#,
      with: "$1",
      options: .regularExpression
    )
    text = text.replacingOccurrences(
      of: #"(?<!\w)_(?=\S)(.+?)(?<=\S)_(?!\w)"#,
      with: "$1",
      options: .regularExpression
    )
    text = text.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
    return text.trimmingCharacters(in: .whitespacesAndNewlines)
  }
}

private struct UserMessageBubble: View {
  let text: String
  var compact: Bool = false
  @Environment(\.consolePalette) private var palette
  @State private var expanded = false

  private static let collapseLineThreshold = 12
  private static let collapseCharThreshold = 900
  private static let previewLineLimit = 8

  private var displayText: String {
    text.isEmpty ? "…" : text
  }

  private var isLong: Bool {
    if displayText.count > Self.collapseCharThreshold { return true }
    var newlines = 0
    for character in displayText where character == "\n" {
      newlines += 1
      if newlines >= Self.collapseLineThreshold { return true }
    }
    return false
  }

  var body: some View {
    HStack {
      Spacer(minLength: compact ? 20 : 48)
      Group {
        if isLong {
          VStack(alignment: .leading, spacing: 6) {
            ZStack(alignment: .bottom) {
              Text(displayText)
                .font(ConsoleFont.sans(13))
                .lineSpacing(2)
                .lineLimit(expanded ? nil : Self.previewLineLimit)
                .truncationMode(.tail)
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
              if !expanded {
                LinearGradient(
                  stops: [
                    .init(color: palette.surface.opacity(0), location: 0),
                    .init(color: palette.surface.opacity(0.9), location: 0.8),
                    .init(color: palette.surface, location: 1),
                  ],
                  startPoint: .top,
                  endPoint: .bottom
                )
                .frame(height: 28)
                .allowsHitTesting(false)
              }
            }
            Button {
              expanded.toggle()
            } label: {
              HStack(spacing: 4) {
                Text(expanded ? "Show less" : "Show more")
                Image(systemName: expanded ? "chevron.up" : "chevron.down")
                  .font(.system(size: 9, weight: .semibold))
              }
              .font(ConsoleFont.sans(11.5, weight: .medium))
              .foregroundStyle(palette.textMuted)
              .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(expanded ? "Show less" : "Show more")
            .accessibilityValue(expanded ? "Expanded" : "Collapsed")
          }
        } else {
          Text(displayText)
            .font(ConsoleFont.sans(13))
            .lineSpacing(2)
            .textSelection(.enabled)
        }
      }
      .padding(.horizontal, 14)
      .padding(.vertical, 10)
      .frame(maxWidth: compact ? nil : 540, alignment: .leading)
      .background(palette.surface)
      .overlay(
        RoundedRectangle(cornerRadius: ConsoleShape.promptRadius)
          .strokeBorder(palette.promptHairline, lineWidth: 1)
      )
      .clipShape(RoundedRectangle(cornerRadius: ConsoleShape.promptRadius))
    }
  }
}

public struct TranscriptRowView: View {
  let row: TranscriptRow
  var compact: Bool = false
  @Environment(\.consolePalette) private var palette

  public var body: some View {
    switch row.kind {
    case "user_message":
      UserMessageBubble(text: row.body, compact: compact)
    case "assistant_message":
      let trimmedBody = row.body.trimmingCharacters(in: .whitespacesAndNewlines)
      if !trimmedBody.isEmpty || row.streaming {
        AssistantMessageView(text: trimmedBody.isEmpty ? "…" : row.body, compact: compact)
      }
    case "command_execution", "file_change", "file_search", "dynamic_tool":
      ToolTableRow(row: row, compact: compact)
    case "reasoning":
      ReasoningRowView(row: row, compact: compact)
    default:
      let displayTitle = humanizedTitle(row.title.isEmpty ? row.kind : row.title)
      if isRedundantRowBody(title: displayTitle, kind: row.kind, body: row.body) {
        HStack(spacing: 6) {
          Image(systemName: statusIcon(for: row.kind))
            .font(.system(size: 11))
            .foregroundStyle(palette.textMuted)
          Text(displayTitle)
            .font(ConsoleFont.sans(12, weight: .medium))
            .foregroundStyle(palette.text)
          Spacer(minLength: 0)
          if !row.detail.isEmpty {
            Text(row.detail)
              .font(ConsoleFont.sans(11.5))
              .foregroundStyle(palette.textMuted)
          }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(palette.codeSlab)
        .clipShape(RoundedRectangle(cornerRadius: 6))
      } else {
        VStack(alignment: .leading, spacing: 5) {
          HStack(spacing: 6) {
            Text(displayTitle)
              .font(ConsoleFont.sans(12, weight: .medium))
              .foregroundStyle(palette.textMuted)
            if !row.detail.isEmpty {
              Spacer(minLength: 8)
              Text(row.detail)
                .font(ConsoleFont.sans(11))
                .foregroundStyle(palette.textMuted)
            }
          }
          if !row.body.isEmpty {
            MarkdownLite(text: row.body, compact: compact, bodyFontSize: 12.5)
              .foregroundStyle(palette.textMuted)
          }
        }
      }
    }
  }

  private func humanizedTitle(_ raw: String) -> String {
    let cleaned = raw
      .replacingOccurrences(of: "_", with: " ")
      .trimmingCharacters(in: .whitespacesAndNewlines)
    switch cleaned.lowercased() {
    case "dynamic tool": return "Tool call"
    case "todo list": return "To-do list"
    default:
      guard let first = cleaned.first else { return raw }
      return first.uppercased() + cleaned.dropFirst()
    }
  }

  private func statusIcon(for kind: String) -> String {
    switch kind {
    case "todo_list": return "checklist"
    case "dynamic_tool": return "wrench.and.screwdriver"
    default: return "circle.dotted"
    }
  }

  private func isRedundantRowBody(title: String, kind: String, body: String) -> Bool {
    let trimmed = body.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { return true }
    let normBody = trimmed.lowercased().replacingOccurrences(of: "_", with: " ")
    let normTitle = title.lowercased().replacingOccurrences(of: "_", with: " ")
    let normKind = kind.lowercased().replacingOccurrences(of: "_", with: " ")
    return normBody == normTitle || normBody == normKind
  }
}

struct ToolTableRow: View {
  let row: TranscriptRow
  var compact: Bool = false
  @Environment(\.consolePalette) private var palette
  @State private var expanded = false

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      if hasExpandableContent {
        Button {
          expanded.toggle()
        } label: {
          rowHeader
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityValue(expanded ? "Expanded" : "Collapsed")
      } else {
        rowHeader
      }
      if expanded, hasExpandableContent {
        expandedDetailView
      }
    }
    .font(ConsoleFont.sans(12))
  }

  @ViewBuilder
  private var rowHeader: some View {
    if compact {
      if isRedundantBody {
        HStack(spacing: 6) {
          if hasExpandableContent { disclosureChevron }
          Text(stepLabel)
            .font(ConsoleFont.sans(12, weight: .medium))
            .foregroundStyle(palette.text)
          Spacer(minLength: 8)
          if !row.detail.isEmpty {
            Text(row.detail)
              .font(ConsoleFont.sans(11.5))
              .foregroundStyle(palette.textMuted)
              .lineLimit(1)
          }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(palette.codeSlab)
        .clipShape(RoundedRectangle(cornerRadius: 6))
      } else {
        VStack(alignment: .leading, spacing: 4) {
          HStack(spacing: 6) {
            if hasExpandableContent { disclosureChevron }
            Text(stepLabel)
              .font(ConsoleFont.sans(11, weight: .medium))
              .foregroundStyle(palette.textMuted)
            Spacer()
            if !row.detail.isEmpty {
              Text(row.detail)
                .font(ConsoleFont.sans(11))
                .foregroundStyle(palette.textMuted)
                .lineLimit(1)
            }
          }
          Text(singleLinePreview(row.body))
            .font(ConsoleFont.mono(11.5))
            .lineLimit(1)
            .truncationMode(.tail)
            .padding(.horizontal, 8)
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(palette.codeSlab)
            .clipShape(RoundedRectangle(cornerRadius: 6))
        }
      }
    } else {
      HStack(alignment: .firstTextBaseline, spacing: 12) {
        HStack(spacing: 4) {
          if hasExpandableContent { disclosureChevron }
          Text(stepLabel)
        }
        .frame(width: 64, alignment: .leading)
        if isRedundantBody {
          Text(fallbackToolLabel)
            .font(ConsoleFont.sans(12))
            .foregroundStyle(palette.textMuted)
            .lineLimit(1)
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
          Text(singleLinePreview(row.body))
            .font(ConsoleFont.mono(12))
            .lineLimit(1)
            .truncationMode(.tail)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(palette.codeSlab)
            .clipShape(RoundedRectangle(cornerRadius: 4))
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        Text(row.detail)
          .lineLimit(1)
          .frame(width: 88, alignment: .trailing)
          .foregroundStyle(palette.textMuted)
      }
    }
  }

  private var disclosureChevron: some View {
    Image(systemName: expanded ? "chevron.down" : "chevron.right")
      .font(.system(size: 8.5, weight: .semibold))
      .foregroundStyle(palette.textMuted.opacity(0.65))
  }

  private var expandedDetailView: some View {
    let trimmedBody = row.body.trimmingCharacters(in: .whitespacesAndNewlines)
    let trimmedDetail = row.detail.trimmingCharacters(in: .whitespacesAndNewlines)
    let copyPayload = [isRedundantBody ? "" : trimmedBody, trimmedDetail]
      .filter { !$0.isEmpty }
      .joined(separator: "\n")
    return VStack(alignment: .leading, spacing: 6) {
      HStack(alignment: .top, spacing: 8) {
        VStack(alignment: .leading, spacing: 6) {
          if !isRedundantBody, !trimmedBody.isEmpty {
            Text(trimmedBody)
              .font(ConsoleFont.mono(11.5))
              .foregroundStyle(palette.text)
              .textSelection(.enabled)
              .fixedSize(horizontal: false, vertical: true)
              .frame(maxWidth: .infinity, alignment: .leading)
          }
          if !isRedundantBody, !trimmedBody.isEmpty, !trimmedDetail.isEmpty {
            Rectangle().fill(palette.hairline).frame(height: 1)
          }
          if !trimmedDetail.isEmpty {
            Text(trimmedDetail)
              .font(ConsoleFont.mono(11))
              .foregroundStyle(palette.textMuted)
              .textSelection(.enabled)
              .fixedSize(horizontal: false, vertical: true)
              .frame(maxWidth: .infinity, alignment: .leading)
          }
        }
        if !copyPayload.isEmpty {
          Button {
            copyText(copyPayload)
          } label: {
            Image(systemName: "doc.on.doc")
              .font(.system(size: 10))
              .foregroundStyle(palette.textMuted)
              .padding(2)
              .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Copy tool detail")
          .help("Copy")
        }
      }
    }
    .padding(.horizontal, 10)
    .padding(.vertical, 8)
    .background(palette.codeSlab)
    .overlay(
      RoundedRectangle(cornerRadius: 6, style: .continuous)
        .strokeBorder(palette.hairline, lineWidth: 1)
    )
    .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
  }

  private var hasExpandableContent: Bool {
    let trimmedBody = row.body.trimmingCharacters(in: .whitespacesAndNewlines)
    let trimmedDetail = row.detail.trimmingCharacters(in: .whitespacesAndNewlines)
    return !trimmedDetail.isEmpty
      || (!isRedundantBody && (trimmedBody.contains("\n") || trimmedBody.count > 72))
  }

  private func singleLinePreview(_ raw: String) -> String {
    raw
      .split(whereSeparator: { $0.isNewline })
      .map { $0.trimmingCharacters(in: .whitespaces) }
      .filter { !$0.isEmpty }
      .joined(separator: " ")
  }

  private var stepLabel: String {
    if !row.title.isEmpty, row.title != "Command" { return row.title }
    switch row.kind {
    case "file_search": return "Read"
    case "file_change": return "Edit"
    case "dynamic_tool": return "Tool call"
    default: return "Test"
    }
  }

  private var isRedundantBody: Bool {
    let body = normalized(row.body)
    if body.isEmpty { return true }
    return body == normalized(stepLabel) || body == normalized(row.kind)
  }

  private var fallbackToolLabel: String {
    switch row.kind {
    case "file_search": return "File search"
    case "file_change": return "File edit"
    case "dynamic_tool": return "Tool call"
    default: return "Command"
    }
  }

  private func normalized(_ value: String) -> String {
    value
      .trimmingCharacters(in: .whitespacesAndNewlines)
      .lowercased()
      .replacingOccurrences(of: "_", with: " ")
  }
}

private struct PendingRuntimeRequestCard: View {
  @Bindable var client: MicrocodeClient
  let threadId: String
  let request: PendingRuntimeRequest
  @Environment(\.consolePalette) private var palette
  @State private var responding = false
  @State private var selectedByQuestion: [String: [String]] = [:]
  @State private var customByQuestion: [String: String] = [:]

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      headerRow
      let trimmedSummary = request.summary.trimmingCharacters(in: .whitespacesAndNewlines)
      if !trimmedSummary.isEmpty {
        Text(trimmedSummary)
          .font(ConsoleFont.sans(12.5))
          .foregroundStyle(palette.textMuted)
          .textSelection(.enabled)
          .fixedSize(horizontal: false, vertical: true)
      }
      if hasCodeSlab {
        codeSlab
      }
      if !request.questions.isEmpty {
        questionsBody
      } else if !decisionOptions.isEmpty {
        optionsBody
      } else {
        defaultApprovalBody
      }
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(
      RoundedRectangle(cornerRadius: ConsoleShape.promptRadius, style: .continuous)
        .fill(palette.surface)
        .shadow(color: Color.black.opacity(0.05), radius: 10, y: 3)
    )
    .overlay(
      RoundedRectangle(cornerRadius: ConsoleShape.promptRadius, style: .continuous)
        .strokeBorder(palette.promptHairline, lineWidth: 1)
    )
    .onAppear {
      for question in request.questions {
        if customByQuestion[question.id] == nil, let initial = question.initialAnswer {
          customByQuestion[question.id] = initial
        }
      }
    }
  }

  private var headerRow: some View {
    HStack(alignment: .center, spacing: 7) {
      Image(systemName: iconName)
        .font(.system(size: 12, weight: .semibold))
        .foregroundStyle(palette.ember)
      Text(request.title)
        .font(ConsoleFont.sans(13, weight: .semibold))
        .foregroundStyle(palette.text)
        .fixedSize(horizontal: false, vertical: true)
      Spacer(minLength: 8)
      if !kindLabel.isEmpty {
        Text(kindLabel)
          .font(ConsoleFont.mono(10, weight: .medium))
          .foregroundStyle(palette.textMuted)
          .padding(.horizontal, 6)
          .padding(.vertical, 2)
          .background(palette.codeSlab)
          .overlay(
            Capsule().strokeBorder(palette.hairline, lineWidth: 1)
          )
          .clipShape(Capsule())
          .fixedSize()
      }
    }
  }

  private var trimmedCommand: String? {
    guard let command = request.command?.trimmingCharacters(in: .whitespacesAndNewlines),
      !command.isEmpty
    else { return nil }
    return command
  }

  private var trimmedPath: String? {
    guard let path = request.path?.trimmingCharacters(in: .whitespacesAndNewlines),
      !path.isEmpty
    else { return nil }
    return path
  }

  private var hasCodeSlab: Bool {
    trimmedCommand != nil || trimmedPath != nil
  }

  private var codeSlab: some View {
    VStack(alignment: .leading, spacing: 4) {
      if let path = trimmedPath {
        Text(path)
          .font(ConsoleFont.mono(11.5))
          .foregroundStyle(trimmedCommand == nil ? palette.text : palette.textMuted)
          .textSelection(.enabled)
          .lineLimit(2)
          .truncationMode(.middle)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      if let command = trimmedCommand {
        Text(command)
          .font(ConsoleFont.mono(11.5))
          .foregroundStyle(palette.text)
          .textSelection(.enabled)
          .lineLimit(6)
          .truncationMode(.tail)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
    }
    .padding(.horizontal, 10)
    .padding(.vertical, 8)
    .background(palette.codeSlab)
    .overlay(
      RoundedRectangle(cornerRadius: 6, style: .continuous)
        .strokeBorder(palette.hairline, lineWidth: 1)
    )
    .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
  }

  private var decisionOptions: [PendingRuntimeRequestOption] {
    request.options.filter { option in
      guard let decision = option.decision?.trimmingCharacters(in: .whitespacesAndNewlines) else {
        return false
      }
      return !decision.isEmpty
    }
  }

  private var questionsBody: some View {
    let resolvedAnswers = buildQuestionAnswers()
    return VStack(alignment: .leading, spacing: 10) {
      ForEach(request.questions) { question in
        VStack(alignment: .leading, spacing: 6) {
          if !question.header.isEmpty, question.header != question.id {
            Text(question.header)
              .font(ConsoleFont.mono(10, weight: .medium))
              .foregroundStyle(palette.textMuted)
              .textCase(.uppercase)
          }
          Text(question.question)
            .font(ConsoleFont.sans(12.5, weight: .medium))
            .foregroundStyle(palette.text)
            .fixedSize(horizontal: false, vertical: true)
          if !question.options.isEmpty {
            VStack(alignment: .leading, spacing: 5) {
              ForEach(Array(question.options.enumerated()), id: \.offset) { _, option in
                questionOptionRow(question: question, option: option)
              }
            }
          }
          if question.allowCustomAnswer {
            TextField("Or type a custom answer…", text: customBinding(for: question), axis: .vertical)
              .textFieldStyle(.plain)
              .lineLimit(1...3)
              .font(ConsoleFont.sans(12.5))
              .foregroundStyle(palette.text)
              .tint(palette.ember)
              .disabled(responding)
              .padding(.horizontal, 10)
              .padding(.vertical, 7)
              .background(palette.canvas)
              .overlay(
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                  .strokeBorder(palette.hairlineStrong, lineWidth: 1)
              )
              .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
          }
        }
      }
      HStack(spacing: 8) {
        Spacer(minLength: 0)
        if responding {
          ProgressView().controlSize(.small)
        }
        Button {
          guard let answers = resolvedAnswers else { return }
          submitAnswers(answers)
        } label: {
          Text("Submit")
            .font(ConsoleFont.sans(12, weight: .semibold))
            .foregroundStyle(
              resolvedAnswers != nil && !responding ? palette.accentForeground : palette.textMuted
            )
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background(
              resolvedAnswers != nil && !responding ? palette.ember : palette.sidebarRowSelected
            )
            .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
        }
        .buttonStyle(.plain)
        .disabled(responding || resolvedAnswers == nil)
      }
    }
  }

  private func questionOptionRow(
    question: PendingRuntimeRequestQuestion,
    option: PendingRuntimeRequestOption
  ) -> some View {
    let optionValue = option.value ?? option.label
    let selected = isOptionSelected(question: question, optionValue: optionValue)
    let icon = question.multiSelect
      ? (selected ? "checkmark.square.fill" : "square")
      : (selected ? "largecircle.fill.circle" : "circle")
    return Button {
      toggleOption(question: question, optionValue: optionValue)
    } label: {
      HStack(alignment: .top, spacing: 8) {
        Image(systemName: icon)
          .font(.system(size: 12.5, weight: .medium))
          .foregroundStyle(selected ? palette.ember : palette.textMuted)
          .padding(.top, 1)
        VStack(alignment: .leading, spacing: 2) {
          Text(option.label)
            .font(ConsoleFont.sans(12.5, weight: .medium))
            .foregroundStyle(palette.text)
            .fixedSize(horizontal: false, vertical: true)
          if let description = option.description, !description.isEmpty {
            Text(description)
              .font(ConsoleFont.sans(11.5))
              .foregroundStyle(palette.textMuted)
              .fixedSize(horizontal: false, vertical: true)
          }
        }
        Spacer(minLength: 0)
      }
      .padding(.horizontal, 10)
      .padding(.vertical, 7)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(selected ? palette.ember.opacity(0.08) : palette.canvas.opacity(0.5))
      .overlay(
        RoundedRectangle(cornerRadius: 7, style: .continuous)
          .strokeBorder(selected ? palette.promptHairline : palette.hairlineStrong, lineWidth: 1)
      )
      .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
      .contentShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
    }
    .buttonStyle(.plain)
    .disabled(responding)
  }

  private var optionsBody: some View {
    let options = decisionOptions
    let stackVertically = options.count > 3 || options.contains(where: { $0.label.count > 22 })
    return VStack(alignment: .leading, spacing: 6) {
      let warnings = options.compactMap(\.warning).filter { !$0.isEmpty }
      if let warning = warnings.first {
        Text(warning)
          .font(ConsoleFont.sans(11.5))
          .foregroundStyle(palette.ember)
          .fixedSize(horizontal: false, vertical: true)
      }
      if stackVertically {
        VStack(alignment: .leading, spacing: 6) {
          ForEach(Array(options.enumerated()), id: \.offset) { _, option in
            decisionButton(
              label: option.label,
              decision: option.decision ?? "",
              primary: option.decision == "accept",
              fullWidth: true
            )
          }
          if responding {
            HStack {
              Spacer(minLength: 0)
              ProgressView().controlSize(.small)
            }
          }
        }
      } else {
        HStack(spacing: 6) {
          Spacer(minLength: 0)
          if responding {
            ProgressView().controlSize(.small)
          }
          ForEach(Array(options.enumerated()), id: \.offset) { _, option in
            decisionButton(
              label: option.label,
              decision: option.decision ?? "",
              primary: option.decision == "accept",
              fullWidth: false
            )
          }
        }
      }
    }
  }

  private var defaultApprovalBody: some View {
    HStack(spacing: 6) {
      Spacer(minLength: 0)
      if responding {
        ProgressView().controlSize(.small)
      }
      decisionButton(label: "Decline", decision: "decline", primary: false, fullWidth: false)
      decisionButton(label: "Approve", decision: "accept", primary: true, fullWidth: false)
    }
  }

  private func decisionButton(label: String, decision: String, primary: Bool, fullWidth: Bool) -> some View {
    Button {
      submitDecision(decision)
    } label: {
      Text(label)
        .font(ConsoleFont.sans(12, weight: primary ? .semibold : .medium))
        .foregroundStyle(primary ? palette.accentForeground : palette.text)
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .frame(maxWidth: fullWidth ? .infinity : nil, alignment: fullWidth ? .leading : .center)
        .background(primary ? palette.ember : palette.canvas)
        .overlay(
          RoundedRectangle(cornerRadius: 7, style: .continuous)
            .strokeBorder(primary ? palette.ember : palette.hairlineStrong, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
    }
    .buttonStyle(.plain)
    .disabled(responding)
  }

  private func customBinding(for question: PendingRuntimeRequestQuestion) -> Binding<String> {
    Binding(
      get: { customByQuestion[question.id] ?? "" },
      set: { nextValue in
        customByQuestion[question.id] = nextValue
        if question.initialAnswer != nil
          || !nextValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        {
          selectedByQuestion[question.id] = nil
        }
      }
    )
  }

  private func isOptionSelected(
    question: PendingRuntimeRequestQuestion,
    optionValue: String
  ) -> Bool {
    if question.allowCustomAnswer,
      let custom = customByQuestion[question.id]?.trimmingCharacters(in: .whitespacesAndNewlines),
      !custom.isEmpty
    {
      return false
    }
    return selectedByQuestion[question.id]?.contains(optionValue) ?? false
  }

  private func toggleOption(question: PendingRuntimeRequestQuestion, optionValue: String) {
    customByQuestion[question.id] = ""
    if question.multiSelect {
      var current = selectedByQuestion[question.id] ?? []
      if let index = current.firstIndex(of: optionValue) {
        current.remove(at: index)
      } else {
        current.append(optionValue)
      }
      selectedByQuestion[question.id] = current
    } else {
      selectedByQuestion[question.id] = [optionValue]
    }
  }

  private func buildQuestionAnswers() -> [String: AnySendable]? {
    var answers: [String: AnySendable] = [:]
    for question in request.questions {
      let selectionsRequired =
        question.multiSelect && question.required && question.minSelections != nil
      let rawCustom = customByQuestion[question.id]
      let trimmedCustom = rawCustom?.trimmingCharacters(in: .whitespacesAndNewlines)
      let customAnswer: String?
      if !question.allowCustomAnswer {
        customAnswer = nil
      } else if question.initialAnswer != nil {
        customAnswer = rawCustom
      } else if let trimmedCustom, !trimmedCustom.isEmpty {
        customAnswer = trimmedCustom
      } else {
        customAnswer = nil
      }

      if let customAnswer, !customAnswer.isEmpty, !selectionsRequired {
        answers[question.id] = AnySendable(customAnswer)
        continue
      }
      if !question.required, question.options.isEmpty {
        answers[question.id] = AnySendable("")
        continue
      }

      let selected = selectedByQuestion[question.id] ?? []
      if question.multiSelect {
        if selected.isEmpty {
          if selectionsRequired { return nil }
          if let customAnswer {
            answers[question.id] = AnySendable(customAnswer)
          } else if question.required {
            return nil
          } else {
            answers[question.id] = AnySendable([String]())
          }
        } else if selected.count >= (question.minSelections ?? 1) {
          answers[question.id] = AnySendable(selected)
        } else {
          return nil
        }
      } else if let first = selected.first {
        answers[question.id] = AnySendable(first)
      } else if let customAnswer {
        answers[question.id] = AnySendable(customAnswer)
      } else if question.required {
        return nil
      }
    }
    return answers
  }

  private func submitDecision(_ decision: String) {
    guard !responding, !decision.isEmpty else { return }
    responding = true
    Task {
      defer { responding = false }
      _ = await client.respondToRuntimeRequest(
        threadId: threadId,
        requestId: request.id,
        decision: decision
      )
    }
  }

  private func submitAnswers(_ answers: [String: AnySendable]) {
    guard !responding else { return }
    responding = true
    Task {
      defer { responding = false }
      _ = await client.respondToRuntimeRequest(
        threadId: threadId,
        requestId: request.id,
        answers: answers
      )
    }
  }

  private var iconName: String {
    switch request.kind {
    case "user_input": return "questionmark.bubble"
    case "command": return "terminal"
    case "file-change": return "doc.badge.gearshape"
    case "file-read": return "doc.text.magnifyingglass"
    case "mcp-elicitation": return "puzzlepiece.extension"
    case "dynamic_tool_call": return "wrench.and.screwdriver"
    case "auth_refresh": return "key"
    default: return "hand.raised"
    }
  }

  private var kindLabel: String {
    switch request.kind {
    case "user_input": return "Input"
    case "command": return "Command"
    case "file-change": return "File change"
    case "file-read": return "File read"
    case "mcp-elicitation": return "MCP"
    case "dynamic_tool_call": return "Tool"
    case "auth_refresh": return "Auth"
    case "permission": return "Permission"
    default:
      return request.kind
        .replacingOccurrences(of: "_", with: " ")
        .replacingOccurrences(of: "-", with: " ")
        .capitalized
    }
  }
}

private struct ComposerErrorBanner: View {
  let message: String
  let onDismiss: () -> Void
  @Environment(\.consolePalette) private var palette

  var body: some View {
    HStack(alignment: .top, spacing: 8) {
      Image(systemName: "exclamationmark.circle")
        .font(.system(size: 12.5, weight: .medium))
        .foregroundStyle(palette.ember)
        .padding(.top, 1)
      Text(message)
        .font(ConsoleFont.sans(12))
        .foregroundStyle(palette.text)
        .lineLimit(3)
        .fixedSize(horizontal: false, vertical: true)
        .textSelection(.enabled)
      Spacer(minLength: 4)
      Button(action: onDismiss) {
        Image(systemName: "xmark")
          .font(.system(size: 10.5, weight: .semibold))
          .foregroundStyle(palette.textMuted)
          .frame(width: 20, height: 20)
          .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Dismiss error")
      .help("Dismiss")
    }
    .padding(.horizontal, 12)
    .padding(.vertical, 8)
    .background(palette.surface)
    .overlay(
      RoundedRectangle(cornerRadius: ConsoleShape.chipRadius, style: .continuous)
        .strokeBorder(palette.hairlineStrong, lineWidth: 1)
    )
    .clipShape(RoundedRectangle(cornerRadius: ConsoleShape.chipRadius, style: .continuous))
  }
}

public struct ComposerBar: View {
  @Bindable var client: MicrocodeClient
  var usesSideChat: Bool
  var compact: Bool
  var hero: Bool
  @Environment(\.consolePalette) private var palette
  #if os(iOS)
  @State private var showModelSheet = false
  #endif

  public init(client: MicrocodeClient, compact: Bool = false, hero: Bool = false, usesSideChat: Bool = false) {
    self.client = client
    self.compact = compact
    self.hero = hero
    self.usesSideChat = usesSideChat
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: compact ? 8 : 10) {
      TextField(
        compact ? "Ask anything…" : "Ask anything. @ files, $ skills, / commands",
        text: usesSideChat ? $client.sideChatDraft : $client.draft,
        axis: .vertical
      )
      .textFieldStyle(.plain)
      .lineLimit(hero ? 2...8 : 1...8)
      .font(ConsoleFont.sans(14))
      .foregroundStyle(palette.text)
      .tint(palette.ember)
      .onKeyPress(keys: [.return]) { press in
        if press.modifiers.contains(.shift) { return .ignored }
        guard canSend else { return .ignored }
        Task {
          if usesSideChat {
            await client.sendSideChatDraft()
          } else {
            await client.sendDraft()
          }
        }
        return .handled
      }
      HStack(spacing: 8) {
        Image(systemName: "paperclip")
          .font(.system(size: 13.5, weight: .regular))
          .foregroundStyle(palette.textMuted)
          .frame(width: 24, height: 24)
        Spacer(minLength: 8)
        if usesSideChat {
          Text(displayModelLabel)
            .font(ConsoleFont.sans(12))
            .foregroundStyle(palette.textMuted)
            .lineLimit(1)
            .truncationMode(.tail)
            .layoutPriority(-1)
        } else {
          HStack(spacing: 6) {
            if isPlanMode {
              Text("Plan")
                .font(ConsoleFont.sans(11, weight: .medium))
                .foregroundStyle(palette.ember)
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .background(palette.ember.opacity(0.12))
                .clipShape(Capsule())
                .fixedSize()
                .accessibilityLabel("Plan mode active")
            }
            composerModelMenu
          }
        }
        Image(systemName: "mic")
          .font(.system(size: 13.5, weight: .regular))
          .foregroundStyle(palette.textMuted)
          .frame(width: 24, height: 24)
        HStack(spacing: 6) {
          if isRunning {
            Button {
              Task { await client.stopSelected() }
            } label: {
              Image(systemName: "stop.fill")
                .font(.system(size: 9.5, weight: .bold))
                .frame(width: 28, height: 28)
                .background(palette.ember)
                .foregroundStyle(palette.accentForeground)
                .clipShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Stop")
            .help("Stop")
          }
          if !isRunning || canSend {
            Button(action: {
              Task {
                if usesSideChat {
                  await client.sendSideChatDraft()
                } else {
                  await client.sendDraft()
                }
              }
            }) {
              Image(systemName: "arrow.up")
                .font(.system(size: 13, weight: .semibold))
                .frame(width: 28, height: 28)
                .background(canSend ? palette.ember : palette.sidebarRowSelected)
                .foregroundStyle(canSend ? palette.accentForeground : palette.textMuted)
                .clipShape(Circle())
            }
            .buttonStyle(.plain)
            .disabled(!canSend)
            .accessibilityLabel("Send")
          }
        }
      }
    }
    .padding(.horizontal, 14)
    .padding(.top, 12)
    .padding(.bottom, 10)
    .background(
      RoundedRectangle(cornerRadius: ConsoleShape.composerRadius)
        .fill(palette.slab)
        .shadow(color: Color.black.opacity(0.06), radius: 12, y: 4)
    )
    .overlay(
      RoundedRectangle(cornerRadius: ConsoleShape.composerRadius)
        .strokeBorder(palette.hairlineStrong, lineWidth: 1)
    )
  }

  private static let fallbackEffortOptions: [(label: String, value: String)] = [
    ("Default", ""),
    ("Low", "low"),
    ("Medium", "medium"),
    ("High", "high"),
    ("XHigh", "xhigh"),
  ]

  @ViewBuilder
  private var composerModelMenu: some View {
    #if os(macOS)
    Menu {
      composerOptionsMenuContent
    } label: {
      Text(displayModelLabel)
        .font(ConsoleFont.sans(12))
        .foregroundStyle(palette.textMuted)
        .lineLimit(1)
        .truncationMode(.tail)
    }
    .menuStyle(.borderlessButton)
    .menuIndicator(.hidden)
    .padding(.trailing, 13)
    .padding(.vertical, 2)
    .overlay(alignment: .trailing) {
      Image(systemName: "chevron.up.chevron.down")
        .font(.system(size: 8.5, weight: .semibold))
        .foregroundStyle(palette.textMuted.opacity(0.75))
        .allowsHitTesting(false)
    }
    .contentShape(Rectangle())
    .layoutPriority(-1)
    .help(composerAccessibilityValue)
    .accessibilityLabel("Model and composer options")
    .accessibilityValue(composerAccessibilityValue)
    #else
    Button {
      showModelSheet = true
    } label: {
      HStack(spacing: 3) {
        Text(displayModelLabel)
          .lineLimit(1)
          .truncationMode(.tail)
        Image(systemName: "chevron.up.chevron.down")
          .font(.system(size: 8.5, weight: .semibold))
          .foregroundStyle(palette.textMuted.opacity(0.75))
      }
      .font(ConsoleFont.sans(12))
      .foregroundStyle(palette.textMuted)
      .padding(.vertical, 2)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .layoutPriority(-1)
    .accessibilityLabel("Model and composer options")
    .accessibilityValue(composerAccessibilityValue)
    .sheet(isPresented: $showModelSheet) {
      composerModelSheetBody
    }
    #endif
  }

  #if os(iOS)
  private var composerModelSheetBody: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 18) {
          VStack(alignment: .leading, spacing: 8) {
            Text("MODE")
              .font(ConsoleFont.mono(10, weight: .medium))
              .tracking(0.8)
              .foregroundStyle(palette.textMuted)
            HStack(spacing: 8) {
              modelPill("Default", selected: !isPlanMode) {
                modeSelectionBinding.wrappedValue = "default"
              }
              modelPill("Plan", selected: isPlanMode) {
                modeSelectionBinding.wrappedValue = "plan"
              }
            }
          }

          VStack(alignment: .leading, spacing: 8) {
            Text("REASONING EFFORT")
              .font(ConsoleFont.mono(10, weight: .medium))
              .tracking(0.8)
              .foregroundStyle(palette.textMuted)
            ScrollView(.horizontal, showsIndicators: false) {
              HStack(spacing: 8) {
                ForEach(effortMenuOptions, id: \.value) { option in
                  modelPill(option.label, selected: effortSelectionBinding.wrappedValue == option.value) {
                    effortSelectionBinding.wrappedValue = option.value
                  }
                }
              }
            }
          }

          VStack(alignment: .leading, spacing: 8) {
            Text("MODEL")
              .font(ConsoleFont.mono(10, weight: .medium))
              .tracking(0.8)
              .foregroundStyle(palette.textMuted)
            VStack(spacing: 0) {
              modelSheetRow(title: "Default", subtitle: "Use server default", selected: isDefaultModelSelected) {
                selectDefaultModel()
                showModelSheet = false
              }
              if let unmatchedOverrideLabel {
                Divider().overlay(palette.hairline)
                modelSheetRow(title: unmatchedOverrideLabel, subtitle: "Current override", selected: true) {
                  showModelSheet = false
                }
              }
            }
            .background(palette.surface)
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.hairline, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 12))
          }

          ForEach(groupedModelOptions, id: \.providerId) { group in
            VStack(alignment: .leading, spacing: 6) {
              Text(group.providerName.uppercased())
                .font(ConsoleFont.mono(10, weight: .medium))
                .tracking(0.8)
                .foregroundStyle(palette.textMuted)
              VStack(spacing: 0) {
                ForEach(Array(group.options.enumerated()), id: \.element.id) { index, option in
                  if index > 0 {
                    Rectangle().fill(palette.hairline).frame(height: 1).padding(.leading, 14)
                  }
                  modelSheetRow(
                    title: modelOptionDisplayLabel(option),
                    subtitle: option.ready ? nil : "Unavailable",
                    selected: matchingSelectedModelOption?.id == option.id
                  ) {
                    selectModelOption(option)
                    showModelSheet = false
                  }
                }
              }
              .background(palette.surface)
              .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.hairline, lineWidth: 1))
              .clipShape(RoundedRectangle(cornerRadius: 12))
            }
          }
        }
        .padding(16)
      }
      .background(palette.canvas.ignoresSafeArea())
      .navigationTitle("Model & mode")
      .navigationBarTitleDisplayMode(.inline)
      .toolbarBackground(palette.canvas, for: .navigationBar)
      .toolbarBackground(.visible, for: .navigationBar)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Done") { showModelSheet = false }
            .foregroundStyle(palette.ember)
        }
      }
    }
    .environment(\.consolePalette, palette)
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
    .presentationBackground(palette.canvas)
  }

  private func modelPill(_ title: String, selected: Bool, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Text(title)
        .font(ConsoleFont.sans(12.5, weight: selected ? .semibold : .regular))
        .foregroundStyle(selected ? palette.accentForeground : palette.text)
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .background(selected ? palette.ember : palette.surface)
        .overlay(
          RoundedRectangle(cornerRadius: 9)
            .stroke(selected ? palette.ember : palette.hairlineStrong, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 9))
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }

  private func modelSheetRow(title: String, subtitle: String?, selected: Bool, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      HStack(spacing: 10) {
        VStack(alignment: .leading, spacing: 2) {
          Text(title)
            .font(ConsoleFont.sans(13.5, weight: selected ? .semibold : .regular))
            .foregroundStyle(palette.text)
            .lineLimit(1)
          if let subtitle {
            Text(subtitle)
              .font(ConsoleFont.sans(11.5))
              .foregroundStyle(palette.textMuted)
              .lineLimit(1)
          }
        }
        Spacer(minLength: 8)
        if selected {
          Image(systemName: "checkmark")
            .font(.system(size: 12.5, weight: .semibold))
            .foregroundStyle(palette.ember)
        }
      }
      .padding(.horizontal, 14)
      .padding(.vertical, 11)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }
  #endif

  @ViewBuilder
  private var composerOptionsMenuContent: some View {
    modelMenuItem(title: "Default", isSelected: isDefaultModelSelected) {
      selectDefaultModel()
    }
    if let unmatchedOverrideLabel {
      modelMenuItem(title: unmatchedOverrideLabel, isSelected: true) {}
    }
    Menu {
      Picker("Mode", selection: modeSelectionBinding) {
        Text("Default").tag("default")
        Text("Plan").tag("plan")
      }
      .pickerStyle(.inline)
      .labelsHidden()
    } label: {
      Text(isPlanMode ? "Mode · Plan" : "Mode")
    }
    Menu {
      Picker("Reasoning effort", selection: effortSelectionBinding) {
        ForEach(effortMenuOptions, id: \.value) { option in
          Text(option.label).tag(option.value)
        }
      }
      .pickerStyle(.inline)
      .labelsHidden()
    } label: {
      Text(activeEffortLabel.map { "Reasoning effort · \($0)" } ?? "Reasoning effort")
    }
    if !modelOptions.isEmpty {
      Divider()
      if shouldGroupModelOptions {
        ForEach(groupedModelOptions, id: \.providerId) { group in
          if group.options.count > 1 {
            Menu(group.providerName) {
              ForEach(group.options) { option in
                modelMenuItem(
                  title: modelOptionDisplayLabel(option),
                  isSelected: matchingSelectedModelOption?.id == option.id
                ) {
                  selectModelOption(option)
                }
              }
            }
          } else if let option = group.options.first {
            modelMenuItem(
              title: flatModelOptionLabel(option),
              isSelected: matchingSelectedModelOption?.id == option.id
            ) {
              selectModelOption(option)
            }
          }
        }
      } else {
        ForEach(modelOptions) { option in
          modelMenuItem(
            title: flatModelOptionLabel(option),
            isSelected: matchingSelectedModelOption?.id == option.id
          ) {
            selectModelOption(option)
          }
        }
      }
    }
  }

  private func modelMenuItem(title: String, isSelected: Bool, action: @escaping () -> Void) -> some View {
    Toggle(
      title,
      isOn: Binding(
        get: { isSelected },
        set: { _ in action() }
      )
    )
  }

  private var availableProviders: [ProviderRow] {
    let ready = client.providers.filter(\.ready)
    return ready.isEmpty ? client.providers : ready
  }

  private var modelOptions: [ComposerModelOption] {
    let all = client.availableModelOptions
    let ready = all.filter(\.ready)
    let base = ready.isEmpty ? all : ready
    if !base.isEmpty { return base }
    return availableProviders.map { provider in
      let label: String
      if provider.model.isEmpty
        || provider.model.caseInsensitiveCompare(provider.id) == .orderedSame
        || provider.model.caseInsensitiveCompare(provider.name) == .orderedSame
      {
        label = provider.name
      } else {
        label = formatModelLabel(provider.model)
      }
      return ComposerModelOption(
        providerId: provider.id,
        providerName: provider.name,
        model: provider.model,
        label: label,
        ready: provider.ready
      )
    }
  }

  private var groupedModelOptions: [(providerId: String, providerName: String, options: [ComposerModelOption])] {
    var order: [String] = []
    var byProvider: [String: (name: String, options: [ComposerModelOption])] = [:]
    for option in modelOptions {
      if var existing = byProvider[option.providerId] {
        existing.options.append(option)
        byProvider[option.providerId] = existing
      } else {
        order.append(option.providerId)
        let displayName = option.providerName.trimmingCharacters(in: .whitespacesAndNewlines)
        byProvider[option.providerId] = (
          name: displayName.isEmpty ? formatModelLabel(option.providerId) : displayName,
          options: [option]
        )
      }
    }
    return order.compactMap { providerId in
      guard let entry = byProvider[providerId] else { return nil }
      return (providerId: providerId, providerName: entry.name, options: entry.options)
    }
  }

  private var shouldGroupModelOptions: Bool {
    let groups = groupedModelOptions
    return modelOptions.count > 8
      || (groups.count > 1 && groups.contains(where: { $0.options.count > 1 }))
  }

  private var isDefaultModelSelected: Bool {
    client.selectedProvider == nil && client.selectedModel == nil
  }

  private var matchingSelectedModelOption: ComposerModelOption? {
    if let selectedProvider = client.selectedProvider, !selectedProvider.isEmpty {
      if let selectedModel = client.selectedModel, !selectedModel.isEmpty {
        return modelOptions.first {
          $0.providerId == selectedProvider && $0.model == selectedModel
        }
      }
      return modelOptions.first { $0.providerId == selectedProvider && $0.isDefault }
        ?? modelOptions.first { $0.providerId == selectedProvider }
    }
    if let selectedModel = client.selectedModel, !selectedModel.isEmpty {
      return modelOptions.first { $0.model == selectedModel }
    }
    return nil
  }

  private var unmatchedOverrideLabel: String? {
    guard !isDefaultModelSelected else { return nil }
    guard matchingSelectedModelOption == nil else { return nil }
    if let model = client.selectedModel?.trimmingCharacters(in: .whitespacesAndNewlines), !model.isEmpty {
      return formatModelLabel(model)
    }
    if let provider = client.selectedProvider?.trimmingCharacters(in: .whitespacesAndNewlines), !provider.isEmpty {
      return formatModelLabel(provider)
    }
    return nil
  }

  private func selectDefaultModel() {
    client.selectedProvider = nil
    client.selectedModel = nil
    client.selectedEffort = nil
  }

  private func selectModelOption(_ option: ComposerModelOption) {
    client.selectedProvider = option.providerId
    client.selectedModel = option.model
    if let currentEffort = client.selectedEffort?.trimmingCharacters(in: .whitespacesAndNewlines),
      !currentEffort.isEmpty,
      !option.effortOptions.isEmpty,
      !option.effortOptions.contains(where: { $0.id.caseInsensitiveCompare(currentEffort) == .orderedSame })
    {
      client.selectedEffort = nil
    }
  }

  private var effortMenuOptions: [(label: String, value: String)] {
    let dynamicOptions = client.availableEffortOptions
    guard !dynamicOptions.isEmpty else { return Self.fallbackEffortOptions }
    var items: [(label: String, value: String)] = [("Default", "")]
    var seen: Set<String> = [""]
    for option in dynamicOptions {
      let id = option.id.trimmingCharacters(in: .whitespacesAndNewlines)
      let key = id.lowercased()
      guard !id.isEmpty, seen.insert(key).inserted else { continue }
      let rawLabel = option.label.trimmingCharacters(in: .whitespacesAndNewlines)
      let label = rawLabel.isEmpty ? formatModelLabel(id) : rawLabel
      items.append((label: label, value: id))
    }
    return items.count > 1 ? items : Self.fallbackEffortOptions
  }

  private var modeSelectionBinding: Binding<String> {
    Binding(
      get: { isPlanMode ? "plan" : "default" },
      set: { next in
        client.interactionMode = next == "plan" ? "plan" : "default"
      }
    )
  }

  private var effortSelectionBinding: Binding<String> {
    Binding(
      get: { normalizedEffort },
      set: { next in
        client.selectedEffort = next.isEmpty ? nil : next
      }
    )
  }

  private var isPlanMode: Bool {
    client.interactionMode == "plan"
  }

  private var normalizedEffort: String {
    let raw = client.selectedEffort?
      .trimmingCharacters(in: .whitespacesAndNewlines)
      .lowercased() ?? ""
    guard !raw.isEmpty else { return "" }
    return effortMenuOptions.first(where: { $0.value.lowercased() == raw })?.value ?? ""
  }

  private var activeEffortLabel: String? {
    let current = normalizedEffort
    guard !current.isEmpty else { return nil }
    return effortMenuOptions.first(where: { $0.value == current })?.label
  }

  private var displayModelLabel: String {
    if usesSideChat {
      return client.sideChatProjection?.modelLabel ?? client.projection?.modelLabel ?? "Showcase"
    }
    if let matched = matchingSelectedModelOption {
      return modelOptionDisplayLabel(matched)
    }
    if let selectedModel = client.selectedModel?.trimmingCharacters(in: .whitespacesAndNewlines),
      !selectedModel.isEmpty
    {
      return formatModelLabel(selectedModel)
    }
    if let selectedProvider = client.selectedProvider,
      let provider = client.providers.first(where: { $0.id == selectedProvider })
    {
      return formatModelLabel(provider.model.isEmpty ? provider.name : provider.model)
    }
    if let modelLabel = client.projection?.modelLabel, !modelLabel.isEmpty {
      return modelLabel
    }
    if let firstOption = modelOptions.first(where: \.isDefault) ?? modelOptions.first {
      return modelOptionDisplayLabel(firstOption)
    }
    if let readyModel = client.providers.first(where: \.ready)?.model, !readyModel.isEmpty {
      return formatModelLabel(readyModel)
    }
    return client.providers.first?.name ?? "Showcase"
  }

  private var composerAccessibilityValue: String {
    var parts = [displayModelLabel]
    if isPlanMode { parts.append("Plan mode") }
    if let effort = activeEffortLabel { parts.append("\(effort) reasoning effort") }
    return parts.joined(separator: ", ")
  }

  private func modelOptionDisplayLabel(_ option: ComposerModelOption) -> String {
    let raw = option.label.trimmingCharacters(in: .whitespacesAndNewlines)
    if !raw.isEmpty {
      return formatModelLabel(raw)
    }
    let model = option.model.trimmingCharacters(in: .whitespacesAndNewlines)
    if !model.isEmpty {
      return formatModelLabel(model)
    }
    return option.providerName
  }

  private func flatModelOptionLabel(_ option: ComposerModelOption) -> String {
    let label = modelOptionDisplayLabel(option)
    let providerName = option.providerName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard groupedModelOptions.count > 1,
      !providerName.isEmpty,
      !label.localizedCaseInsensitiveContains(providerName)
    else {
      return label
    }
    return "\(providerName) · \(label)"
  }

  private func formatModelLabel(_ raw: String) -> String {
    raw == raw.lowercased() ? raw.capitalized : raw
  }

  private var isRunning: Bool {
    !hero && !usesSideChat && isThreadActive(client.selectedThread)
  }

  private var canSend: Bool {
    let value = usesSideChat ? client.sideChatDraft : client.draft
    return !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }
}

extension View {
  func composerBottomDock(
    client: MicrocodeClient,
    compact: Bool,
    usesSideChat: Bool = false,
    horizontalPadding: CGFloat,
    maxWidth: CGFloat? = nil
  ) -> some View {
    modifier(
      ComposerBottomDockModifier(
        client: client,
        compact: compact,
        usesSideChat: usesSideChat,
        horizontalPadding: horizontalPadding,
        maxWidth: maxWidth
      )
    )
  }
}

private struct ComposerBottomDockModifier: ViewModifier {
  @Bindable var client: MicrocodeClient
  var compact: Bool
  var usesSideChat: Bool
  var horizontalPadding: CGFloat
  var maxWidth: CGFloat?
  @Environment(\.consolePalette) private var palette

  func body(content: Content) -> some View {
    content
      .safeAreaInset(edge: .bottom, spacing: 0) {
        VStack(spacing: 8) {
          if !usesSideChat,
            let threadId = client.selectedThreadId,
            let req = client.activePendingRequest,
            client.projection == nil || client.projection?.threadId.isEmpty != false
              || client.projection?.threadId == threadId
          {
            PendingRuntimeRequestCard(client: client, threadId: threadId, request: req)
              .id(req.id)
          }
          if !usesSideChat, let error = client.lastError, !error.isEmpty {
            ComposerErrorBanner(message: error) {
              client.lastError = nil
            }
          }
          ComposerBar(client: client, compact: compact, usesSideChat: usesSideChat)
        }
        .padding(.horizontal, horizontalPadding)
        .padding(.top, 14)
        .padding(.bottom, compact ? 14 : 12)
        .frame(maxWidth: maxWidth)
        .frame(maxWidth: .infinity)
        .background(
          VStack(spacing: 0) {
            LinearGradient(
              stops: [
                .init(color: palette.canvas.opacity(0), location: 0),
                .init(color: palette.canvas.opacity(0.92), location: 0.72),
                .init(color: palette.canvas, location: 1),
              ],
              startPoint: .top,
              endPoint: .bottom
            )
            .frame(height: 26)
            palette.canvas
          }
          .padding(.top, -20)
          .allowsHitTesting(false)
        )
      }
      .clipped()
  }
}

func copyText(_ text: String) {
  #if os(macOS)
  NSPasteboard.general.clearContents()
  NSPasteboard.general.setString(text, forType: .string)
  #else
  UIPasteboard.general.string = text
  #endif
}
