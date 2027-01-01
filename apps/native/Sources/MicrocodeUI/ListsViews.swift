import MicrocodeCore
import SwiftUI

public struct PullRequestsList: View {
  @Bindable var client: MicrocodeClient
  @Environment(\.consolePalette) private var palette
  @Environment(\.colorScheme) private var colorScheme
  @State private var query = ""
  @State private var sortOrder: ListSortOrder = .updated
  @State private var statusFilter: PullRequestStatusFilter = .all
  @State private var selectedPullRequest: PullRequestRow?
  @FocusState private var searchFocused: Bool

  public init(client: MicrocodeClient) {
    self.client = client
  }

  private var displayedPullRequests: [PullRequestRow] {
    let filtered = client.pullRequests.filter { statusFilter.matches($0.status) }
    return sortRows(filtered, by: sortOrder, updatedAt: \.updatedAt, number: \.number)
  }

  public var body: some View {
    let rows = displayedPullRequests
    VStack(alignment: .leading, spacing: 0) {
      ListSearchBar(
        placeholder: "Search pull requests, or label:bug",
        query: $query,
        focused: $searchFocused,
        sortOrder: $sortOrder,
        pullRequestFilter: $statusFilter,
        onSubmit: { Task { await client.loadPullRequests(query: query) } },
        onClear: {
          query = ""
          Task { await client.loadPullRequests() }
        }
      )

      Rectangle().fill(palette.hairline).frame(height: 1)

      if rows.isEmpty {
        ListEmptyState(
          systemName: "arrow.triangle.branch",
          title: client.pullRequests.isEmpty ? "No pull requests" : "No matching pull requests",
          detail: !client.pullRequests.isEmpty
            ? "Try a different filter."
            : (query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
              ? "No open pull requests in this project."
              : "Try a different search query.")
        )
      } else {
        ScrollView {
          LazyVStack(alignment: .leading, spacing: 0) {
            ForEach(rows) { row in
              Button {
                selectedPullRequest = row
              } label: {
                PullRequestListRow(row: row, dark: colorScheme == .dark)
                  .contentShape(Rectangle())
              }
              .buttonStyle(.plain)
              Rectangle().fill(palette.hairline).frame(height: 1)
            }
          }
        }
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    .background(palette.canvas)
    .duoClearSideBar()
    .task { await client.loadPullRequests() }
    .sheet(item: $selectedPullRequest) { row in
      PullRequestDetailSheet(client: client, row: row, onClose: { selectedPullRequest = nil })
    }
  }
}

public struct IssuesListView: View {
  @Bindable var client: MicrocodeClient
  var showsHeader: Bool
  @Environment(\.consolePalette) private var palette
  @Environment(\.colorScheme) private var colorScheme
  @State private var query = ""
  @State private var sortOrder: ListSortOrder = .updated
  @State private var selectedIssue: IssueRow?
  @FocusState private var searchFocused: Bool

  public init(client: MicrocodeClient, showsHeader: Bool = false) {
    self.client = client
    self.showsHeader = showsHeader
  }

  private var displayedIssues: [IssueRow] {
    sortRows(client.issues, by: sortOrder, updatedAt: \.updatedAt, number: \.number)
  }

  public var body: some View {
    let rows = displayedIssues
    VStack(alignment: .leading, spacing: 0) {
      if showsHeader {
        Text("Issues")
          .font(ConsoleFont.sans(18, weight: .semibold))
          .foregroundStyle(palette.text)
          .padding(.horizontal, 16)
          .padding(.top, 14)
      }

      ListSearchBar(
        placeholder: "Search issues",
        query: $query,
        focused: $searchFocused,
        sortOrder: $sortOrder,
        pullRequestFilter: nil,
        onSubmit: { Task { await client.loadIssues(query: query) } },
        onClear: {
          query = ""
          Task { await client.loadIssues() }
        }
      )

      Rectangle().fill(palette.hairline).frame(height: 1)

      if rows.isEmpty {
        ListEmptyState(
          systemName: "circle.circle",
          title: "No issues",
          detail: query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ? "No open issues in this project."
            : "Try a different search query."
        )
      } else {
        ScrollView {
          LazyVStack(alignment: .leading, spacing: 0) {
            ForEach(rows) { row in
              Button {
                selectedIssue = row
              } label: {
                IssueListRow(row: row, dark: colorScheme == .dark)
                  .contentShape(Rectangle())
              }
              .buttonStyle(.plain)
              Rectangle().fill(palette.hairline).frame(height: 1)
            }
          }
        }
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    .background(palette.canvas)
    .duoClearSideBar()
    .task { await client.loadIssues() }
    .sheet(item: $selectedIssue) { row in
      IssueDetailSheet(client: client, row: row, onClose: { selectedIssue = nil })
    }
  }
}

public struct UsageConsentView: View {
  var onAllow: () -> Void
  var onDeny: () -> Void
  var showsHeader: Bool
  @Environment(\.consolePalette) private var palette
  @State private var allowClaude = true
  @State private var allowCodex = true
  @State private var hoveringDeny = false

  public init(onAllow: @escaping () -> Void, onDeny: @escaping () -> Void, showsHeader: Bool = false) {
    self.onAllow = onAllow
    self.onDeny = onDeny
    self.showsHeader = showsHeader
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if showsHeader {
        HStack(spacing: 6) {
          Text("Usage")
            .font(ConsoleFont.sans(13, weight: .medium))
            .foregroundStyle(palette.text)
          Text("/ All environments / All providers")
            .font(ConsoleFont.sans(13))
            .foregroundStyle(palette.textMuted)
            .lineLimit(1)
          Spacer()
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 12)

        Rectangle().fill(palette.hairline).frame(height: 1)
      }

      ScrollView {
        VStack {
          VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 6) {
              if !showsHeader {
                Text("ALL ENVIRONMENTS · ALL PROVIDERS")
                  .font(ConsoleFont.mono(10, weight: .medium))
                  .foregroundStyle(palette.textMuted)
              }
              Text("Show agent usage?")
                .font(ConsoleFont.sans(20, weight: .semibold))
                .foregroundStyle(palette.text)
              Text("Microcode reads these from each agent, system-wide. Pick which agents to allow.")
                .font(ConsoleFont.sans(13))
                .foregroundStyle(palette.textMuted)
                .lineSpacing(2)
            }

            VStack(spacing: 8) {
              usageRow("Claude", "Session history and sign-in", isOn: $allowClaude)
              usageRow("Codex", "Session history", isOn: $allowCodex)
            }

            HStack(spacing: 8) {
              Spacer()
              Button("Don't allow", action: onDeny)
                .buttonStyle(.plain)
                .font(ConsoleFont.sans(13, weight: .medium))
                .foregroundStyle(palette.text)
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(hoveringDeny ? palette.sidebarRowSelected.opacity(0.6) : palette.codeSlab)
                .clipShape(RoundedRectangle(cornerRadius: 8))
                .overlay(
                  RoundedRectangle(cornerRadius: 8)
                    .stroke(palette.hairlineStrong, lineWidth: 1)
                )
                .onHover { hoveringDeny = $0 }
              Button("Allow", action: onAllow)
                .buttonStyle(EmberButtonStyle())
            }
            .padding(.top, 4)
          }
          .padding(24)
          .frame(maxWidth: 420)
          .background(palette.slab)
          .clipShape(RoundedRectangle(cornerRadius: 14))
          .overlay(
            RoundedRectangle(cornerRadius: 14)
              .stroke(palette.hairlineStrong, lineWidth: 1)
          )
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 20)
        .padding(.vertical, 40)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    .background(palette.canvas)
    .duoClearSideBar()
  }

  private func usageRow(_ name: String, _ detail: String, isOn: Binding<Bool>) -> some View {
    HStack(spacing: 12) {
      VStack(alignment: .leading, spacing: 2) {
        Text(name)
          .font(ConsoleFont.sans(13.5, weight: .medium))
          .foregroundStyle(palette.text)
        Text(detail)
          .font(ConsoleFont.sans(11.5))
          .foregroundStyle(palette.textMuted)
      }
      Spacer()
      Toggle("", isOn: isOn)
        .labelsHidden()
        .toggleStyle(.switch)
        .controlSize(.small)
        .tint(palette.ember)
        .accessibilityLabel(name)
    }
    .padding(.horizontal, 12)
    .padding(.vertical, 10)
    .background(palette.codeSlab)
    .clipShape(RoundedRectangle(cornerRadius: 10))
    .overlay(
      RoundedRectangle(cornerRadius: 10)
        .stroke(palette.hairline, lineWidth: 1)
    )
  }
}

private enum ListSortOrder: String, CaseIterable, Identifiable {
  case updated
  case number

  var id: String { rawValue }

  var label: String {
    switch self {
    case .updated: return "Updated"
    case .number: return "Number"
    }
  }
}

private enum PullRequestStatusFilter: String, CaseIterable, Identifiable {
  case all
  case ready
  case draft
  case review
  case failing

  var id: String { rawValue }

  var label: String {
    switch self {
    case .all: return "All"
    case .ready: return "Ready"
    case .draft: return "Draft"
    case .review: return "Review"
    case .failing: return "Failing"
    }
  }

  func matches(_ status: String) -> Bool {
    let normalized = status.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    switch self {
    case .all:
      return true
    case .failing:
      return normalized.contains("fail") || normalized.contains("change")
    case .draft:
      return normalized.contains("draft")
    case .review:
      return normalized.contains("pending") || normalized.contains("review")
    case .ready:
      if normalized.isEmpty { return true }
      return !normalized.contains("fail")
        && !normalized.contains("close")
        && !normalized.contains("change")
        && !normalized.contains("merg")
        && !normalized.contains("draft")
        && !normalized.contains("pending")
        && !normalized.contains("review")
    }
  }
}

private func sortRows<T>(
  _ rows: [T],
  by order: ListSortOrder,
  updatedAt: (T) -> String,
  number: (T) -> Int
) -> [T] {
  rows.sorted { lhs, rhs in
    switch order {
    case .updated:
      let lDate = updatedAt(lhs)
      let rDate = updatedAt(rhs)
      if lDate != rDate {
        if lDate.isEmpty { return false }
        if rDate.isEmpty { return true }
        return lDate > rDate
      }
      return number(lhs) > number(rhs)
    case .number:
      return number(lhs) > number(rhs)
    }
  }
}

private struct ListSearchBar: View {
  let placeholder: String
  @Binding var query: String
  var focused: FocusState<Bool>.Binding
  @Binding var sortOrder: ListSortOrder
  var pullRequestFilter: Binding<PullRequestStatusFilter>?
  let onSubmit: () -> Void
  let onClear: () -> Void
  @Environment(\.consolePalette) private var palette

  var body: some View {
    HStack(spacing: 8) {
      HStack(spacing: 7) {
        Image(systemName: "magnifyingglass")
          .font(.system(size: 12, weight: .medium))
          .foregroundStyle(palette.textMuted)
        TextField(placeholder, text: $query)
          .textFieldStyle(.plain)
          .font(ConsoleFont.sans(13))
          .foregroundStyle(palette.text)
          .focused(focused)
          .onSubmit(onSubmit)
        if !query.isEmpty {
          Button(action: onClear) {
            Image(systemName: "xmark.circle.fill")
              .font(.system(size: 12))
              .foregroundStyle(palette.textMuted)
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Clear search")
        }
      }
      .padding(.horizontal, 10)
      .frame(height: 32)
      .background(palette.surface)
      .clipShape(RoundedRectangle(cornerRadius: 8))
      .overlay(
        RoundedRectangle(cornerRadius: 8)
          .stroke(focused.wrappedValue ? palette.ember.opacity(0.6) : palette.hairlineStrong, lineWidth: 1)
      )

      ListHeaderMenu(title: sortOrder.label, active: sortOrder != .updated, help: "Sort order") {
        Picker("Sort", selection: $sortOrder) {
          ForEach(ListSortOrder.allCases) { option in
            Text(option.label).tag(option)
          }
        }
        .pickerStyle(.inline)
        .labelsHidden()
      }

      if let pullRequestFilter {
        let activeFilter = pullRequestFilter.wrappedValue
        ListHeaderMenu(
          title: activeFilter == .all ? "Filter" : activeFilter.label,
          active: activeFilter != .all,
          help: "Filter by status"
        ) {
          Picker("Status", selection: pullRequestFilter) {
            ForEach(PullRequestStatusFilter.allCases) { option in
              Text(option.label).tag(option)
            }
          }
          .pickerStyle(.inline)
          .labelsHidden()
        }
      }
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 10)
  }
}

private struct ListHeaderMenu<Content: View>: View {
  let title: String
  let active: Bool
  let help: String
  @ViewBuilder let content: () -> Content
  @Environment(\.consolePalette) private var palette
  @State private var isHovered = false

  var body: some View {
    #if os(macOS)
    Menu {
      content()
    } label: {
      Text(title)
        .font(ConsoleFont.sans(12, weight: active ? .medium : .regular))
        .foregroundStyle(active ? palette.text : palette.textMuted)
        .lineLimit(1)
    }
    .menuStyle(.borderlessButton)
    .menuIndicator(.hidden)
    .padding(.leading, 8)
    .padding(.trailing, 20)
    .frame(height: 32)
    .overlay(alignment: .trailing) {
      Image(systemName: "chevron.down")
        .font(.system(size: 8.5, weight: .semibold))
        .foregroundStyle(palette.textMuted)
        .padding(.trailing, 7)
        .allowsHitTesting(false)
    }
    .background(isHovered || active ? palette.sidebarRowSelected.opacity(active ? 0.8 : 0.55) : palette.surface)
    .clipShape(RoundedRectangle(cornerRadius: 8))
    .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.hairlineStrong, lineWidth: 1))
    .fixedSize()
    .onHover { isHovered = $0 }
    .help(help)
    .accessibilityLabel(help)
    #else
    Menu {
      content()
    } label: {
      HStack(spacing: 4) {
        Text(title)
          .lineLimit(1)
        Image(systemName: "chevron.down")
          .font(.system(size: 8.5, weight: .semibold))
          .foregroundStyle(palette.textMuted)
      }
      .font(ConsoleFont.sans(12, weight: active ? .medium : .regular))
      .foregroundStyle(active ? palette.text : palette.textMuted)
      .padding(.horizontal, 8)
      .frame(height: 32)
      .background(active ? palette.sidebarRowSelected.opacity(0.8) : palette.surface)
      .clipShape(RoundedRectangle(cornerRadius: 8))
      .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.hairlineStrong, lineWidth: 1))
    }
    .fixedSize()
    .accessibilityLabel(help)
    #endif
  }
}

private struct ListEmptyState: View {
  let systemName: String
  let title: String
  let detail: String
  @Environment(\.consolePalette) private var palette

  var body: some View {
    VStack(spacing: 8) {
      Image(systemName: systemName)
        .font(.system(size: 22, weight: .light))
        .foregroundStyle(palette.textMuted.opacity(0.75))
      Text(title)
        .font(ConsoleFont.sans(13.5, weight: .medium))
        .foregroundStyle(palette.text)
      Text(detail)
        .font(ConsoleFont.sans(12))
        .foregroundStyle(palette.textMuted)
        .multilineTextAlignment(.center)
    }
    .padding(24)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

private struct PullRequestListRow: View {
  let row: PullRequestRow
  let dark: Bool
  @Environment(\.consolePalette) private var palette
  @State private var hovering = false

  private var statusLabel: String {
    row.status.isEmpty ? "Ready to merge" : row.status
  }

  private var statusColor: Color {
    let normalized = statusLabel.lowercased()
    if normalized.contains("fail") || normalized.contains("close") || normalized.contains("change") {
      return dark ? Color(hex: 0xEB7A6E) : Color(hex: 0xB33A2E)
    }
    if normalized.contains("merg") {
      return dark ? Color(hex: 0xB396E0) : Color(hex: 0x6B4C9A)
    }
    if normalized.contains("draft") || normalized.contains("pending") || normalized.contains("review") {
      return palette.textMuted
    }
    return dark ? Color(hex: 0x7EC878) : Color(hex: 0x2F6B2B)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack(spacing: 6) {
        Text(row.title)
          .font(ConsoleFont.sans(13, weight: .medium))
          .foregroundStyle(palette.text)
          .lineLimit(1)
        Text(verbatim: "#\(row.number)")
          .font(ConsoleFont.mono(11.5))
          .monospacedDigit()
          .foregroundStyle(palette.textMuted)
          .layoutPriority(1)
        Spacer(minLength: 8)
        Text(statusLabel)
          .font(ConsoleFont.sans(11, weight: .medium))
          .foregroundStyle(statusColor)
          .padding(.horizontal, 7)
          .padding(.vertical, 2)
          .background(statusColor.opacity(dark ? 0.16 : 0.1))
          .clipShape(Capsule())
          .lineLimit(1)
          .layoutPriority(1)
      }
      if !row.author.isEmpty || !row.repository.isEmpty {
        HStack(spacing: 6) {
          if !row.author.isEmpty {
            Text(row.author)
          }
          if !row.author.isEmpty && !row.repository.isEmpty {
            Text("·")
          }
          if !row.repository.isEmpty {
            Text(row.repository)
          }
          Spacer()
        }
        .font(ConsoleFont.sans(11))
        .foregroundStyle(palette.textMuted)
        .lineLimit(1)
      }
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 10)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(hovering ? palette.sidebarRowSelected.opacity(0.32) : Color.clear)
    .onHover { hovering = $0 }
  }
}

private struct IssueListRow: View {
  let row: IssueRow
  let dark: Bool
  @Environment(\.consolePalette) private var palette
  @State private var hovering = false

  private var openColor: Color {
    dark ? Color(hex: 0x7EC878) : Color(hex: 0x2F6B2B)
  }

  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      Image(systemName: "circle")
        .font(.system(size: 13, weight: .medium))
        .foregroundStyle(openColor)
        .padding(.top, 2)
      VStack(alignment: .leading, spacing: 3) {
        HStack(spacing: 6) {
          Text(row.title)
            .font(ConsoleFont.sans(13, weight: .medium))
            .foregroundStyle(palette.text)
            .lineLimit(1)
          Text(verbatim: row.displayKey.isEmpty ? "#\(row.number)" : row.displayKey)
            .font(ConsoleFont.mono(11.5))
            .monospacedDigit()
            .foregroundStyle(palette.textMuted)
            .layoutPriority(1)
        }
        if !row.author.isEmpty {
          Text(row.author)
            .font(ConsoleFont.sans(11))
            .foregroundStyle(palette.textMuted)
            .lineLimit(1)
        }
      }
      Spacer()
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 10)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(hovering ? palette.sidebarRowSelected.opacity(0.32) : Color.clear)
    .onHover { hovering = $0 }
  }
}
