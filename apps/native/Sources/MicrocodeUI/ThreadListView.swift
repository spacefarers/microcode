import MicrocodeCore
import SwiftUI

public struct ThreadListView: View {
  @Bindable var client: MicrocodeClient
  var onSelect: (String) -> Void
  var onNewThread: () -> Void
  var onOpenPalette: () -> Void
  var onOpenSettings: () -> Void
  var onOpenPullRequests: () -> Void
  var onOpenIssues: () -> Void
  var onOpenUsage: () -> Void
  var onOpenConnect: (() -> Void)?
  @Environment(\.consolePalette) private var palette
  @AppStorage("microcode.sidebarGroupByProject") private var sidebarGroupByProject = false
  @State private var query = ""
  @State private var showArchived = false
  @State private var hoveringSearch = false
  @State private var hoveringArchived = false
  @State private var renamingThread: ThreadShell?
  @State private var renameDraft = ""
  @State private var deletingThread: ThreadShell?
  @FocusState private var searchFocused: Bool

  public init(
    client: MicrocodeClient,
    onSelect: @escaping (String) -> Void,
    onNewThread: @escaping () -> Void = {},
    onOpenPalette: @escaping () -> Void = {},
    onOpenSettings: @escaping () -> Void = {},
    onOpenPullRequests: @escaping () -> Void = {},
    onOpenIssues: @escaping () -> Void = {},
    onOpenUsage: @escaping () -> Void = {},
    onOpenConnect: (() -> Void)? = nil
  ) {
    self.client = client
    self.onSelect = onSelect
    self.onNewThread = onNewThread
    self.onOpenPalette = onOpenPalette
    self.onOpenSettings = onOpenSettings
    self.onOpenPullRequests = onOpenPullRequests
    self.onOpenIssues = onOpenIssues
    self.onOpenUsage = onOpenUsage
    self.onOpenConnect = onOpenConnect
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 8) {
        BrandMark(size: 18)
        environmentMenu
        Spacer(minLength: 0)
      }
      .padding(.horizontal, 12)
      .padding(.top, 12)
      .padding(.bottom, 10)

      HStack(spacing: 6) {
        HStack(spacing: 6) {
          Image(systemName: "magnifyingglass")
            .font(.system(size: 12, weight: .medium))
            .foregroundStyle(palette.textMuted)
          TextField("Search", text: $query)
            .textFieldStyle(.plain)
            .focusEffectDisabled()
            .font(ConsoleFont.sans(12.5))
            .foregroundStyle(palette.text)
            .tint(palette.ember)
            .focused($searchFocused)
            #if os(iOS)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            #endif
            .onSubmit {
              if !trimmedQuery.isEmpty, let first = filtered.first {
                onSelect(first.id)
              }
            }
            .onKeyPress(.escape) {
              guard !query.isEmpty || searchFocused else { return .ignored }
              query = ""
              searchFocused = false
              return .handled
            }
            .accessibilityLabel("Search threads")
          if !query.isEmpty {
            Button {
              query = ""
              searchFocused = true
            } label: {
              Image(systemName: "xmark.circle.fill")
                .font(.system(size: 12))
                .foregroundStyle(palette.textMuted)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Clear search")
          } else {
            #if os(iOS)
            Button(action: onOpenPalette) {
              Image(systemName: "command")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(palette.textMuted)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Open command palette")
            #else
            Button(action: onOpenPalette) {
              Text("/")
                .font(ConsoleFont.mono(10, weight: .medium))
                .foregroundStyle(palette.textMuted)
                .padding(.horizontal, 4)
                .padding(.vertical, 1)
                .background(palette.sidebar.opacity(0.65))
                .clipShape(RoundedRectangle(cornerRadius: 4))
            }
            .buttonStyle(.plain)
            .help("Open command palette (⌘K)")
            .accessibilityLabel("Open command palette")
            #endif
          }
        }
        .padding(.horizontal, 9)
        .frame(height: 30)
        .background(palette.surface)
        .clipShape(RoundedRectangle(cornerRadius: 8))
        .overlay(
          RoundedRectangle(cornerRadius: 8)
            .stroke(
              searchFocused || hoveringSearch ? palette.promptHairline : palette.hairlineStrong,
              lineWidth: 1
            )
        )
        .contentShape(RoundedRectangle(cornerRadius: 8))
        .onHover { hoveringSearch = $0 }

        SidebarIconButton(
          systemName: "square.and.pencil",
          label: "New thread",
          size: 30,
          action: onNewThread
        )
      }
      .padding(.horizontal, 10)
      .padding(.bottom, 8)

      Text("Threads")
        .font(ConsoleFont.sans(11, weight: .medium))
        .foregroundStyle(palette.textMuted)
        .padding(.horizontal, 14)
        .padding(.bottom, 4)

      GeometryReader { geo in
        VStack(alignment: .leading, spacing: 0) {
          ScrollView {
            VStack(alignment: .leading, spacing: 2) {
              if filtered.isEmpty && !trimmedQuery.isEmpty {
                Text("No matching threads")
                  .font(ConsoleFont.sans(12))
                  .foregroundStyle(palette.textMuted)
                  .padding(.horizontal, 8)
                  .padding(.vertical, 10)
              } else if sidebarGroupByProject {
                let groups = groupedByProject
                ForEach(groups) { group in
                  HStack(spacing: 6) {
                    Text(group.title.uppercased())
                      .font(ConsoleFont.mono(10, weight: .medium))
                      .lineLimit(1)
                    Spacer()
                    Text("\(group.threads.count)")
                      .font(ConsoleFont.mono(10, weight: .medium))
                      .monospacedDigit()
                  }
                  .foregroundStyle(palette.textMuted)
                  .padding(.horizontal, 8)
                  .padding(.top, group.id == groups.first?.id ? 2 : 8)
                  .padding(.bottom, 2)

                  ForEach(group.threads) { thread in
                    activeThreadRow(thread)
                  }
                }
              } else {
                ForEach(filtered) { thread in
                  activeThreadRow(thread)
                }
              }
            }
            .padding(.horizontal, 6)
            .padding(.bottom, 6)
            .frame(width: geo.size.width, alignment: .topLeading)
          }
          .frame(maxWidth: .infinity, maxHeight: .infinity)

          Rectangle().fill(palette.hairline).frame(height: 1)

          Button {
            withAnimation(.easeInOut(duration: 0.16)) {
              showArchived.toggle()
            }
          } label: {
            HStack(spacing: 6) {
              Text("ARCHIVED")
                .font(ConsoleFont.mono(10, weight: .medium))
              Spacer()
              Text("\(client.shell.archivedThreads.count)")
                .font(ConsoleFont.mono(10, weight: .medium))
                .monospacedDigit()
              Image(systemName: "chevron.right")
                .font(.system(size: 9, weight: .semibold))
                .rotationEffect(.degrees(showArchived ? 90 : 0))
            }
            .foregroundStyle(hoveringArchived ? palette.text : palette.textMuted)
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .onHover { hoveringArchived = $0 }
          .accessibilityLabel("Archived threads")
          .accessibilityValue("\(client.shell.archivedThreads.count), \(showArchived ? "expanded" : "collapsed")")

          if showArchived {
            Group {
              if client.shell.archivedThreads.isEmpty {
                Text("No archived threads")
                  .font(ConsoleFont.sans(11))
                  .foregroundStyle(palette.textMuted)
                  .padding(.horizontal, 14)
                  .padding(.bottom, 8)
              } else {
                // Shrink-wrap short lists; cap and scroll long lists so the footer stays visible.
                ViewThatFits(in: .vertical) {
                  VStack(alignment: .leading, spacing: 2) {
                    archivedRows
                  }
                  .padding(.horizontal, 6)
                  .padding(.bottom, 6)
                  .frame(width: geo.size.width, alignment: .topLeading)
                  .fixedSize(horizontal: false, vertical: true)

                  ScrollView {
                    LazyVStack(alignment: .leading, spacing: 2) {
                      archivedRows
                    }
                    .padding(.horizontal, 6)
                    .padding(.bottom, 6)
                    .frame(width: geo.size.width, alignment: .topLeading)
                  }
                }
                .frame(maxHeight: min(280, max(0, geo.size.height * 0.45)))
              }
            }
            .transition(.opacity)
          }
        }
        .frame(width: geo.size.width, height: geo.size.height, alignment: .top)
      }

      Rectangle().fill(palette.hairline).frame(height: 1)

      HStack(spacing: 4) {
        SidebarIconButton(systemName: "gearshape", label: "Settings", action: onOpenSettings)
        SidebarIconButton(systemName: "arrow.triangle.branch", label: "Pull requests", action: onOpenPullRequests)
        SidebarIconButton(systemName: "circle.circle", label: "Issues", action: onOpenIssues)
        SidebarIconButton(systemName: "chart.bar", label: "Usage", action: onOpenUsage)
        Spacer()
      }
      .padding(.horizontal, 8)
      .padding(.vertical, 6)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    .background(palette.sidebar)
    .duoClearSideBar()
    .alert(
      "Rename thread",
      isPresented: Binding(
        get: { renamingThread != nil },
        set: { if !$0 { renamingThread = nil } }
      ),
      presenting: renamingThread
    ) { thread in
      TextField("Thread title", text: $renameDraft)
      Button("Cancel", role: .cancel) {
        renamingThread = nil
      }
      Button("Save") {
        let trimmed = renameDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        let threadId = thread.id
        renamingThread = nil
        guard !trimmed.isEmpty, trimmed != thread.title else { return }
        Task { await client.renameThread(threadId, title: trimmed) }
      }
    }
    .confirmationDialog(
      "Delete thread?",
      isPresented: Binding(
        get: { deletingThread != nil },
        set: { if !$0 { deletingThread = nil } }
      ),
      titleVisibility: .visible,
      presenting: deletingThread
    ) { thread in
      Button("Delete", role: .destructive) {
        let threadId = thread.id
        deletingThread = nil
        Task { await client.deleteThread(threadId) }
      }
      Button("Cancel", role: .cancel) {
        deletingThread = nil
      }
    } message: { thread in
      Text("Permanently delete \"\(thread.title)\"? This cannot be undone.")
    }
  }

  @ViewBuilder
  private func activeThreadRow(_ thread: ThreadShell) -> some View {
    ThreadRow(
      thread: thread,
      projectTitle: projectTitle(thread.projectId),
      environmentLabel: client.descriptor?.label,
      selected: thread.id == client.selectedThreadId
    ) {
      onSelect(thread.id)
    }
    .contextMenu {
      activeThreadMenu(for: thread)
    }
  }

  @ViewBuilder
  private func activeThreadMenu(for thread: ThreadShell) -> some View {
    Button("Rename…") {
      renameDraft = thread.title
      renamingThread = thread
    }
    Button(thread.pinnedAt == nil ? "Pin" : "Unpin") {
      Task { await client.pin(thread.id, pinned: thread.pinnedAt == nil) }
    }
    if thread.snoozedUntil != nil {
      Button("Unsnooze") {
        Task { await client.unsnooze(thread.id) }
      }
    }
    Menu("Snooze") {
      Button("1 hour") {
        Task { await client.snooze(thread.id, until: Date().addingTimeInterval(3600)) }
      }
      Button("3 hours") {
        Task { await client.snooze(thread.id, until: Date().addingTimeInterval(3 * 3600)) }
      }
      Button("Tomorrow") {
        Task { await client.snooze(thread.id, until: Self.tomorrowSnoozeDate()) }
      }
    }
    Divider()
    Button("Archive") {
      Task { await client.archive(thread.id) }
    }
    Button("Delete…", role: .destructive) {
      deletingThread = thread
    }
  }

  @ViewBuilder
  private var archivedRows: some View {
    ForEach(client.shell.archivedThreads) { thread in
      ThreadRow(
        thread: thread,
        projectTitle: projectTitle(thread.projectId),
        environmentLabel: client.descriptor?.label,
        selected: thread.id == client.selectedThreadId
      ) {
        onSelect(thread.id)
      }
      .contextMenu {
        Button("Unarchive") {
          Task { await client.unarchive(thread.id) }
        }
        Divider()
        Button("Delete…", role: .destructive) {
          deletingThread = thread
        }
      }
    }
  }

  private var trimmedQuery: String {
    query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
  }

  private struct ProjectThreadGroup: Identifiable {
    let id: String
    let title: String
    let threads: [ThreadShell]
    let latestActivity: String
  }

  private var groupedByProject: [ProjectThreadGroup] {
    var order: [String] = []
    var buckets: [String: [ThreadShell]] = [:]
    var latest: [String: String] = [:]
    for thread in filtered {
      let key = thread.projectId
      if buckets[key] == nil {
        order.append(key)
        buckets[key] = [thread]
        latest[key] = thread.activityTimestamp
      } else {
        buckets[key]?.append(thread)
        if let existing = latest[key], thread.activityTimestamp > existing {
          latest[key] = thread.activityTimestamp
        }
      }
    }
    return order.compactMap { key in
      guard let threads = buckets[key] else { return nil }
      return ProjectThreadGroup(
        id: key,
        title: projectTitle(key),
        threads: threads,
        latestActivity: latest[key] ?? ""
      )
    }
    .sorted { left, right in
      if left.latestActivity != right.latestActivity {
        return left.latestActivity > right.latestActivity
      }
      let titleOrder = left.title.localizedCaseInsensitiveCompare(right.title)
      if titleOrder != .orderedSame {
        return titleOrder == .orderedAscending
      }
      return left.id < right.id
    }
  }

  private var filtered: [ThreadShell] {
    let threads = client.visibleThreads
    let needle = trimmedQuery
    if needle.isEmpty { return threads }
    return threads.filter {
      $0.title.lowercased().contains(needle)
        || projectTitle($0.projectId).lowercased().contains(needle)
    }
  }

  private static func tomorrowSnoozeDate() -> Date {
    let calendar = Calendar.current
    let startOfToday = calendar.startOfDay(for: Date())
    if let tomorrow = calendar.date(byAdding: .day, value: 1, to: startOfToday),
      let morning = calendar.date(byAdding: .hour, value: 9, to: tomorrow)
    {
      return morning
    }
    return Date().addingTimeInterval(86400)
  }

  private var environmentHeaderLabel: String {
    let raw = client.connectedEnvironmentLabel.trimmingCharacters(in: .whitespacesAndNewlines)
    return raw.isEmpty ? "microcode" : raw
  }

  private var environmentMenu: some View {
    #if os(macOS)
    Menu {
      environmentMenuContent
    } label: {
      Text(environmentHeaderLabel)
        .font(ConsoleFont.sans(13, weight: .semibold))
        .foregroundStyle(palette.text)
        .lineLimit(1)
        .truncationMode(.tail)
    }
    .menuStyle(.borderlessButton)
    .menuIndicator(.hidden)
    .padding(.trailing, 14)
    .padding(.vertical, 2)
    .overlay(alignment: .trailing) {
      Image(systemName: "chevron.up.chevron.down")
        .font(.system(size: 8.5, weight: .semibold))
        .foregroundStyle(palette.textMuted.opacity(0.75))
        .allowsHitTesting(false)
    }
    .contentShape(Rectangle())
    .layoutPriority(-1)
    .help("Switch environment")
    .accessibilityLabel("Environment")
    .accessibilityValue(environmentHeaderLabel)
    #else
    Menu {
      environmentMenuContent
    } label: {
      HStack(spacing: 4) {
        Text(environmentHeaderLabel)
          .font(ConsoleFont.sans(13, weight: .semibold))
          .foregroundStyle(palette.text)
          .lineLimit(1)
          .truncationMode(.tail)
        Image(systemName: "chevron.up.chevron.down")
          .font(.system(size: 8.5, weight: .semibold))
          .foregroundStyle(palette.textMuted.opacity(0.75))
      }
      .padding(.vertical, 2)
      .contentShape(Rectangle())
    }
    .layoutPriority(-1)
    .accessibilityLabel("Environment")
    .accessibilityValue(environmentHeaderLabel)
    #endif
  }

  @ViewBuilder
  private var environmentMenuContent: some View {
    Toggle(
      environmentHeaderLabel,
      isOn: Binding(
        get: { true },
        set: { _ in }
      )
    )
    if !client.cloudEnvironments.isEmpty {
      Section("Microcode Connect") {
        ForEach(client.cloudEnvironments) { env in
          let isActive = client.activeConnectionMethod == "relay"
            && client.activeRelayEnvironment?.id == env.id
          Toggle(
            cloudEnvironmentMenuLabel(env),
            isOn: Binding(
              get: { isActive },
              set: { _ in
                guard !isActive else { return }
                Task { await client.connectRelay(env) }
              }
            )
          )
        }
      }
    }
    if let onOpenConnect {
      Divider()
      Button(
        client.clerkAuth.isSignedIn
          ? "Microcode Connect…"
          : "Sign in to Microcode Connect…"
      ) {
        onOpenConnect()
      }
    }
  }

  private func cloudEnvironmentMenuLabel(_ env: RelayEnvironment) -> String {
    guard let online = env.online else { return env.label }
    return "\(env.label) · \(online ? "Online" : "Offline")"
  }

  private func projectTitle(_ id: String) -> String {
    client.shell.projects.first(where: { $0.id == id })?.title ?? "project"
  }
}

public struct ThreadRow: View {
  let thread: ThreadShell
  var projectTitle: String
  var environmentLabel: String?
  let selected: Bool
  let action: () -> Void
  @Environment(\.consolePalette) private var palette
  @State private var hovering = false

  public init(
    thread: ThreadShell,
    projectTitle: String = "",
    environmentLabel: String? = nil,
    selected: Bool,
    action: @escaping () -> Void
  ) {
    self.thread = thread
    self.projectTitle = projectTitle
    self.environmentLabel = environmentLabel
    self.selected = selected
    self.action = action
  }

  public var body: some View {
    Button(action: action) {
      VStack(alignment: .leading, spacing: 3) {
        HStack(spacing: 6) {
          if !projectTitle.isEmpty {
            Text(String(projectTitle.prefix(2)).uppercased())
              .font(ConsoleFont.mono(9, weight: .semibold))
              .foregroundStyle(palette.ember)
              .padding(.horizontal, 3)
              .padding(.vertical, 1)
              .frame(minWidth: 22)
              .background(palette.ember.opacity(0.12))
              .clipShape(RoundedRectangle(cornerRadius: 3))
            Text(projectTitle)
              .font(ConsoleFont.sans(11))
              .foregroundStyle(palette.textMuted)
              .lineLimit(1)
          }
          Spacer(minLength: 4)
          HStack(spacing: 4) {
            if isRunning {
              Circle()
                .fill(palette.ember)
                .frame(width: 6, height: 6)
                .accessibilityLabel("Running")
            }
            if isPinned {
              Image(systemName: "pin.fill")
                .font(.system(size: 9, weight: .medium))
                .foregroundStyle(palette.textMuted)
                .accessibilityLabel("Pinned")
            }
            if isSnoozed {
              Image(systemName: "moon.zzz")
                .font(.system(size: 9, weight: .medium))
                .foregroundStyle(palette.textMuted)
                .accessibilityLabel("Snoozed")
            }
            let time = relativeTime(thread.updatedAt)
            if !time.isEmpty {
              Text(time)
                .font(ConsoleFont.sans(11))
                .monospacedDigit()
                .foregroundStyle(palette.textMuted)
            }
          }
          .layoutPriority(1)
        }
        Text(thread.title)
          .font(ConsoleFont.sans(13, weight: selected ? .medium : .regular))
          .foregroundStyle(palette.text)
          .lineLimit(1)
        if let path = thread.worktreePath, !path.isEmpty {
          Text(path.split(separator: "/").last.map(String.init) ?? path)
            .font(ConsoleFont.sans(11))
            .foregroundStyle(palette.textMuted)
            .lineLimit(1)
        } else if let environmentLabel, !environmentLabel.isEmpty {
          Text(environmentLabel)
            .font(ConsoleFont.sans(11))
            .foregroundStyle(palette.textMuted)
            .lineLimit(1)
        } else if let preview = thread.latestVisibleMessage, !preview.isEmpty {
          Text(preview)
            .font(ConsoleFont.sans(11))
            .foregroundStyle(palette.textMuted)
            .lineLimit(1)
        }
      }
      .padding(.horizontal, 8)
      .padding(.vertical, 7)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(rowBackground)
      .overlay(alignment: .leading) {
        if selected {
          Capsule().fill(palette.ember).frame(width: ConsoleShape.markerWidth).padding(.vertical, 8)
        }
      }
      .clipShape(RoundedRectangle(cornerRadius: 8))
      .contentShape(RoundedRectangle(cornerRadius: 8))
    }
    .buttonStyle(SidebarRowButtonStyle())
    .onHover { hovering = $0 }
  }

  private var rowBackground: Color {
    if selected { return palette.sidebarRowSelected }
    if hovering { return palette.sidebarRowSelected.opacity(0.45) }
    return .clear
  }

  private var isRunning: Bool {
    let status = thread.status.lowercased()
    let hasActiveRun = thread.activeRunId.map { !$0.isEmpty } ?? false
    return hasActiveRun || ["preparing", "queued", "starting", "running"].contains(status)
  }

  private var isPinned: Bool {
    thread.pinnedAt != nil
  }

  private var isSnoozed: Bool {
    guard let raw = thread.snoozedUntil, !raw.isEmpty else { return false }
    guard let date = parseISODate(raw) else { return true }
    return date > Date()
  }

  private func parseISODate(_ raw: String?) -> Date? {
    guard let raw, !raw.isEmpty else { return nil }
    let withFraction = ISO8601DateFormatter()
    withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return withFraction.date(from: raw) ?? ISO8601DateFormatter().date(from: raw)
  }

  private func relativeTime(_ raw: String?) -> String {
    guard let date = parseISODate(raw) else { return "" }
    let seconds = Int(Date().timeIntervalSince(date))
    if seconds < 60 { return "now" }
    if seconds < 3600 { return "\(seconds / 60)m" }
    if seconds < 86400 { return "\(seconds / 3600)h" }
    return "\(seconds / 86400)d"
  }
}

private struct SidebarIconButton: View {
  let systemName: String
  let label: String
  var size: CGFloat = 28
  let action: () -> Void
  @Environment(\.consolePalette) private var palette
  @State private var hovering = false

  var body: some View {
    Button(action: action) {
      Image(systemName: systemName)
        .font(.system(size: 13.5, weight: .regular))
        .foregroundStyle(hovering ? palette.text : palette.textMuted)
        .frame(width: size, height: size)
        .background(hovering ? palette.sidebarRowSelected.opacity(0.55) : Color.clear)
        .clipShape(RoundedRectangle(cornerRadius: 6))
        .contentShape(RoundedRectangle(cornerRadius: 6))
    }
    .buttonStyle(.plain)
    .onHover { hovering = $0 }
    .help(label)
    .accessibilityLabel(label)
  }
}

private struct SidebarRowButtonStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .opacity(configuration.isPressed ? 0.85 : 1)
  }
}
