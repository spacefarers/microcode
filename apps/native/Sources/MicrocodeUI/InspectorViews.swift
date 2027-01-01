import MicrocodeCore
import SwiftUI
import WebKit

public enum InspectorPane: String, CaseIterable, Identifiable {
  case files
  case git
  case agents
  case file
  case terminal
  case browser
  case diff
  case pullRequest
  case linked
  case device
  case subagents
  case sideChat
  public var id: String { rawValue }
}

public struct EnvironmentInspector: View {
  @Bindable var client: MicrocodeClient
  var onOpenDiff: () -> Void
  @Environment(\.consolePalette) private var palette

  public init(client: MicrocodeClient, onOpenDiff: @escaping () -> Void = {}) {
    self.client = client
    self.onOpenDiff = onOpenDiff
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      row(icon: "desktopcomputer", title: client.descriptor?.label ?? "This machine")
      row(icon: "folder", title: "Current checkout")
      row(icon: "chevron.left.forwardslash.chevron.right", title: "Open in editor", trailing: "chevron.down")
      row(icon: "plus", title: "Add project script")
      Rectangle().fill(palette.hairline).frame(height: 1)
      row(icon: "arrow.triangle.branch", title: branchLabel, trailing: "chevron.down")
      Button(action: onOpenDiff) {
        HStack {
          Image(systemName: "plusminus")
          Text("Changes vs \(client.comparisonBaseRef)")
          Spacer()
          Text("+\(client.gitStatus.branchInsertions)")
            .foregroundStyle(Color(hex: 0x3F7A3A))
          Text("-\(client.gitStatus.branchDeletions)")
            .foregroundStyle(palette.ember)
        }
        .font(ConsoleFont.sans(13))
      }
      .buttonStyle(.plain)
      Spacer()
    }
    .padding(14)
    .background(palette.surface)
    .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.hairlineStrong, lineWidth: 1))
    .clipShape(RoundedRectangle(cornerRadius: 12))
    .padding(12)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    .background(palette.canvas)
    .task {
      await client.refreshGit()
    }
  }

  private var branchLabel: String {
    if let ref = client.gitStatus.refName, !ref.isEmpty { return ref }
    return client.comparisonHeadRef
  }

  private func row(icon: String, title: String, trailing: String? = nil) -> some View {
    HStack(spacing: 8) {
      Image(systemName: icon).frame(width: 16)
      Text(title).lineLimit(1)
      Spacer()
      if let trailing {
        Image(systemName: trailing).font(.system(size: 10, weight: .semibold))
      }
    }
    .font(ConsoleFont.sans(13))
    .foregroundStyle(palette.text)
  }
}

private enum InspectorMetrics {
  static let headerHeight: CGFloat = 38
}

public struct RightPanelChooser: View {
  var client: MicrocodeClient?
  var showsTitle: Bool
  var showsShortcuts: Bool
  var onClose: (() -> Void)?
  var onPick: (InspectorPane) -> Void
  @Environment(\.consolePalette) private var palette

  public init(
    client: MicrocodeClient? = nil,
    showsTitle: Bool = true,
    showsShortcuts: Bool = true,
    onClose: (() -> Void)? = nil,
    onPick: @escaping (InspectorPane) -> Void
  ) {
    self.client = client
    self.showsTitle = showsTitle
    self.showsShortcuts = showsShortcuts
    self.onClose = onClose
    self.onPick = onPick
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      if showsTitle || onClose != nil {
        HStack(spacing: 8) {
          if showsTitle {
            Text("Open a surface")
              .font(ConsoleFont.sans(13, weight: .medium))
              .foregroundStyle(palette.text)
          }
          Spacer(minLength: 4)
          if let onClose {
            Button(action: onClose) {
              Image(systemName: "xmark")
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(palette.textMuted)
                .frame(width: 24, height: 24)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close panel")
          }
        }
        .padding(.horizontal, 10)
        .padding(.bottom, 10)
      }
      row("Browser", "globe", "B", .browser)
      row("Terminal", "terminal", "T", .terminal, enabled: client?.workspaceCwd() != nil || client == nil)
      row("Files", "folder", "F", .files, enabled: client?.workspaceCwd() != nil || client == nil)
      row("Diff", "plusminus", "D", .diff, enabled: client?.workspaceCwd() != nil || client == nil)
      row(
        "Pull request",
        "arrow.triangle.branch",
        "P",
        .pullRequest,
        enabled: client?.selectedThreadId != nil || client == nil
      )
      row("Linked items", "link", "L", .linked, enabled: client?.selectedThreadId != nil || client == nil)
      row("Device", "iphone", "M", .device, enabled: client?.selectedThreadId != nil || client == nil)
      row("Subagents", "person.2", "A", .subagents, enabled: client?.selectedThreadId != nil || client == nil)
      row("Side chat", "bubble.left.and.bubble.right", "S", .sideChat, enabled: client?.canOpenSideChat != false)
    }
    .padding(.horizontal, 20)
    .padding(.vertical, 20)
    .frame(maxWidth: 280)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(palette.canvas)
    .duoClearSideBar()
  }

  private func row(
    _ title: String,
    _ icon: String,
    _ key: String,
    _ pane: InspectorPane,
    enabled: Bool = true
  ) -> some View {
    ChooserRow(
      title: title,
      icon: icon,
      shortcut: key,
      showsShortcut: showsShortcuts,
      enabled: enabled,
      hint: enabled ? title : unavailableHint(pane)
    ) {
      if enabled { onPick(pane) }
    }
  }

  private func unavailableHint(_ pane: InspectorPane) -> String {
    switch pane {
    case .browser: return SurfaceCopy.browserUnavailable
    case .terminal, .files: return SurfaceCopy.needsProject
    case .diff, .git: return SurfaceCopy.needsGit
    case .pullRequest: return SurfaceCopy.pullRequestEmpty
    case .linked: return SurfaceCopy.linkedEmpty
    case .device: return SurfaceCopy.deviceNeedsThread
    case .agents, .subagents: return SurfaceCopy.subagentsTabEmpty
    case .sideChat: return SurfaceCopy.sideChatUnavailable
    case .file: return SurfaceCopy.needsProject
    }
  }
}

private struct ChooserRow: View {
  let title: String
  let icon: String
  let shortcut: String
  let showsShortcut: Bool
  let enabled: Bool
  let hint: String
  let action: () -> Void
  @Environment(\.consolePalette) private var palette
  @State private var hovered = false

  var body: some View {
    Button(action: action) {
      HStack(spacing: 10) {
        Image(systemName: icon)
          .font(.system(size: 13, weight: .regular))
          .frame(width: 20, alignment: .center)
          .foregroundStyle(enabled ? palette.textMuted : palette.textMuted.opacity(0.45))
        Text(title)
          .font(ConsoleFont.sans(13))
          .lineLimit(1)
          .truncationMode(.tail)
        Spacer(minLength: 8)
        if showsShortcut {
          Text(shortcut)
            .font(ConsoleFont.mono(10, weight: .medium))
            .foregroundStyle(enabled ? palette.textMuted : palette.textMuted.opacity(0.45))
            .frame(minWidth: 20, minHeight: 18)
            .padding(.horizontal, 3)
            .background(palette.surface.opacity(enabled ? 0.9 : 0.45))
            .overlay(
              RoundedRectangle(cornerRadius: 4)
                .stroke(palette.hairlineStrong.opacity(enabled ? 0.85 : 0.4), lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 4))
        }
      }
      .padding(.horizontal, 10)
      .padding(.vertical, 6)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(hovered && enabled ? palette.sidebarRowSelected.opacity(0.6) : Color.clear)
      .clipShape(RoundedRectangle(cornerRadius: 8))
      .contentShape(Rectangle())
      .foregroundStyle(enabled ? palette.text : palette.textMuted.opacity(0.55))
    }
    .buttonStyle(.plain)
    .disabled(!enabled)
    .help(hint)
    .onHover { hovered = $0 }
  }
}

public struct RightPanelTabs: View {
  @Bindable var client: MicrocodeClient
  @Binding var tabs: [InspectorPane]
  @Binding var active: InspectorPane?
  var onAdd: () -> Void
  @Environment(\.consolePalette) private var palette
  @State private var addHovered = false

  public init(
    client: MicrocodeClient,
    tabs: Binding<[InspectorPane]>,
    active: Binding<InspectorPane?>,
    onAdd: @escaping () -> Void
  ) {
    self.client = client
    self._tabs = tabs
    self._active = active
    self.onAdd = onAdd
  }

  public var body: some View {
    VStack(spacing: 0) {
      HStack(spacing: 4) {
        ScrollViewReader { proxy in
          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 3) {
              ForEach(tabs) { tab in
                RightPanelTabButton(
                  title: tabTitle(tab),
                  icon: tabIcon(tab),
                  isActive: active == tab,
                  onSelect: { active = tab },
                  onClose: { close(tab) }
                )
                .id(tab)
              }
            }
            .padding(.horizontal, 2)
          }
          .onChange(of: active) { _, pane in
            if let pane {
              proxy.scrollTo(pane, anchor: .trailing)
            }
          }
        }
        Button(action: onAdd) {
          Image(systemName: "plus")
            .font(.system(size: 11, weight: .medium))
            .frame(width: 24, height: 24)
            .background(addHovered ? palette.sidebarRowSelected.opacity(0.55) : Color.clear)
            .clipShape(RoundedRectangle(cornerRadius: 6))
            .contentShape(Rectangle())
        }
        .help("Add panel surface")
        .buttonStyle(.plain)
        .foregroundStyle(addHovered ? palette.text : palette.textMuted)
        .onHover { addHovered = $0 }
      }
      .padding(.horizontal, 8)
      .frame(minHeight: InspectorMetrics.headerHeight)
      Rectangle().fill(palette.hairline).frame(height: 1)
      if let active {
        InspectorView(
          client: client,
          pane: active,
          showsHeader: active != .sideChat && active != .diff && active != .files && active != .file,
          onCloseTab: { removeTab(active) }
        )
      } else {
        RightPanelChooser(client: client) { pane in
          open(pane)
        }
      }
    }
    .background(palette.canvas)
  }

  private func open(_ pane: InspectorPane) {
    let tab = pane == .file ? .files : pane
    if tabs.contains(.file) {
      tabs.removeAll { $0 == .file }
      if !tabs.contains(.files) { tabs.append(.files) }
    }
    if !tabs.contains(tab) { tabs.append(tab) }
    active = tab
  }

  private func removeTab(_ tab: InspectorPane) {
    tabs.removeAll { $0 == tab }
    if active == tab { active = tabs.last }
  }

  private func close(_ tab: InspectorPane) {
    removeTab(tab)
    if tab == .sideChat {
      Task { await client.closeSideChat(deleteIfUnused: true) }
    }
  }

  private func tabTitle(_ tab: InspectorPane) -> String {
    switch tab {
    case .file, .files:
      return client.filePreview?.path.split(separator: "/").last.map(String.init) ?? "Files"
    case .sideChat: return "Side chat"
    case .diff, .git: return "Diff"
    case .terminal: return "Terminal"
    case .browser: return "Browser"
    case .pullRequest: return "Pull request"
    case .linked: return "Linked items"
    case .device: return "Device"
    case .agents, .subagents: return "Subagents"
    }
  }

  private func tabIcon(_ tab: InspectorPane) -> String {
    switch tab {
    case .file, .files: return "doc"
    case .sideChat: return "bubble.left.and.bubble.right"
    case .diff, .git: return "plusminus"
    case .terminal: return "terminal"
    case .browser: return "globe"
    case .pullRequest: return "arrow.triangle.branch"
    case .linked: return "link"
    case .device: return "iphone"
    case .agents, .subagents: return "person.2"
    }
  }
}

private struct RightPanelTabButton: View {
  let title: String
  let icon: String
  let isActive: Bool
  let onSelect: () -> Void
  let onClose: () -> Void
  @Environment(\.consolePalette) private var palette
  @State private var hovered = false

  var body: some View {
    HStack(spacing: 2) {
      Button(action: onSelect) {
        HStack(spacing: 5) {
          Image(systemName: icon)
            .font(.system(size: 10))
          Text(title)
            .font(ConsoleFont.sans(12, weight: isActive ? .medium : .regular))
            .lineLimit(1)
            .truncationMode(.middle)
            .frame(maxWidth: 148, alignment: .leading)
        }
        .padding(.leading, 8)
        .padding(.trailing, 2)
        .padding(.vertical, 4)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      Button(action: onClose) {
        Image(systemName: "xmark")
          .font(.system(size: 8, weight: .semibold))
          .frame(width: 18, height: 18)
          .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .opacity(isActive || hovered ? 0.75 : 0)
      .padding(.trailing, 3)
      .help("Close tab")
      .accessibilityLabel("Close \(title)")
    }
    .foregroundStyle(isActive ? palette.text : palette.textMuted)
    .background(
      isActive
        ? palette.sidebarRowSelected
        : (hovered ? palette.sidebarRowSelected.opacity(0.45) : Color.clear)
    )
    .overlay(
      RoundedRectangle(cornerRadius: 6)
        .stroke(isActive ? palette.hairlineStrong.opacity(0.6) : Color.clear, lineWidth: 1)
    )
    .clipShape(RoundedRectangle(cornerRadius: 6))
    .onHover { hovered = $0 }
  }
}

public struct InspectorView: View {
  @Bindable var client: MicrocodeClient
  var pane: InspectorPane
  var showsHeader: Bool
  var onCloseTab: (() -> Void)?
  @Environment(\.consolePalette) private var palette
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var fileQuery = ""
  @State private var browserDraft = ""
  @State private var browserURL: URL?
  @State private var expandedFolders: Set<String> = []
  @State private var filesPaneWidth: CGFloat = 0
  @FocusState private var fileSearchFocused: Bool

  public init(
    client: MicrocodeClient,
    pane: InspectorPane,
    showsHeader: Bool = true,
    onCloseTab: (() -> Void)? = nil
  ) {
    self.client = client
    self.pane = pane
    self.showsHeader = showsHeader
    self.onCloseTab = onCloseTab
  }

  private var showsInlineFilePreview: Bool {
    guard client.filePreview != nil, pane == .files || pane == .file else { return false }
    if sizeClass == .compact { return pane == .file }
    return filesPaneWidth > 0 && filesPaneWidth < 440
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if showsHeader && !showsInlineFilePreview {
        HStack(spacing: 8) {
          if client.filePreview != nil, pane == .files || pane == .file {
            Button {
              client.clearFilePreview()
            } label: {
              HStack(spacing: 4) {
                Image(systemName: "chevron.left")
                  .font(.system(size: 11, weight: .semibold))
                Text("Files")
                  .font(ConsoleFont.sans(13, weight: .medium))
              }
              .padding(.vertical, 2)
              .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
          } else {
            Image(systemName: icon)
              .font(.system(size: 12))
              .foregroundStyle(palette.textMuted)
            Text(title)
              .font(ConsoleFont.sans(13, weight: .medium))
              .lineLimit(1)
          }
          Spacer()
        }
        .padding(.horizontal, 12)
        .frame(minHeight: InspectorMetrics.headerHeight)
        Rectangle().fill(palette.hairline).frame(height: 1)
      }
      content
    }
    .onGeometryChange(for: CGFloat.self) { proxy in
      proxy.size.width
    } action: { width in
      if abs(width - filesPaneWidth) > 1 { filesPaneWidth = width }
    }
    .background(palette.canvas)
    .duoClearSideBar()
    .task(id: pane) {
      switch pane {
      case .files, .file: await client.loadFiles()
      case .git, .diff:
        await client.refreshDiff()
      case .agents, .subagents: client.loadAgents()
      case .terminal: break
      case .pullRequest, .linked:
        await client.refreshGit()
        await client.loadPullRequests()
      case .sideChat:
        if client.canOpenSideChat { await client.openSideChat() }
      case .browser, .device: break
      }
    }
  }

  private var title: String {
    switch pane {
    case .files: return client.filePreview?.path.split(separator: "/").last.map(String.init) ?? "Files"
    case .git, .diff: return "Diff"
    case .agents, .subagents: return "Subagents"
    case .file: return client.filePreview?.path.split(separator: "/").last.map(String.init) ?? "File"
    case .terminal: return "Terminal"
    case .browser: return "Browser"
    case .pullRequest: return "Pull request"
    case .linked: return "Linked items"
    case .device: return "Device"
    case .sideChat: return "Side chat"
    }
  }

  private var icon: String {
    switch pane {
    case .files: return "folder"
    case .git, .diff: return "plusminus"
    case .agents, .subagents: return "person.2"
    case .file: return "doc"
    case .terminal: return "terminal"
    case .browser: return "globe"
    case .pullRequest: return "arrow.triangle.branch"
    case .linked: return "link"
    case .device: return "iphone"
    case .sideChat: return "bubble.left"
    }
  }

  @ViewBuilder
  private var content: some View {
    switch pane {
    case .files:
      filesWorkspace
    case .file:
      filesWorkspace
    case .git, .diff:
      DiffPanelView(client: client)
    case .agents, .subagents:
      subagentsPanel
    case .terminal:
      TerminalDock(client: client)
    case .pullRequest:
      pullRequestPanel
    case .linked:
      linkedPanel
    case .browser:
      browserPanel
    case .device:
      devicePanel
    case .sideChat:
      SideChatPane(client: client, compact: true, onCloseTab: onCloseTab)
    }
  }

  private var subagentsPanel: some View {
    Group {
      if client.agents.isEmpty {
        centeredEmpty(
          title: SurfaceCopy.subagentsPanelEmpty,
          detail: SurfaceCopy.subagentsTabEmpty,
          icon: "person.2"
        )
      } else {
        ScrollView {
          LazyVStack(alignment: .leading, spacing: 0) {
            ForEach(client.agents) { agent in
              SubagentRow(agent: agent) {
                Task { await client.openThread(agent.id) }
              }
              Rectangle().fill(palette.hairline).frame(height: 1)
            }
          }
          .padding(.bottom, 16)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
      }
    }
  }

  private var pullRequestPanel: some View {
    Group {
      if let number = client.gitStatus.pullRequestNumber {
        ScrollView {
          VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
              Image(systemName: "arrow.triangle.branch")
                .font(.system(size: 13))
                .foregroundStyle(palette.textMuted)
              Text(verbatim: "#\(number)")
                .font(ConsoleFont.mono(12, weight: .medium))
                .foregroundStyle(palette.textMuted)
              Spacer()
              if client.gitStatus.branchInsertions > 0 || client.gitStatus.branchDeletions > 0 {
                HStack(spacing: 6) {
                  Text(verbatim: "+\(client.gitStatus.branchInsertions)")
                    .foregroundStyle(Color(hex: 0x3F7A3A))
                  Text(verbatim: "-\(client.gitStatus.branchDeletions)")
                    .foregroundStyle(palette.ember)
                }
                .font(ConsoleFont.mono(11))
              }
            }
            Text(client.gitStatus.pullRequestTitle ?? "Pull request")
              .font(ConsoleFont.sans(14, weight: .medium))
              .foregroundStyle(palette.text)
            HStack(spacing: 6) {
              Text(client.comparisonHeadRef)
                .lineLimit(1)
                .truncationMode(.middle)
              Image(systemName: "arrow.right")
                .font(.system(size: 10))
              Text(client.comparisonBaseRef)
                .lineLimit(1)
                .truncationMode(.middle)
            }
            .font(ConsoleFont.mono(11))
            .foregroundStyle(palette.textMuted)
          }
          .padding(16)
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
      } else {
        centeredEmpty(title: SurfaceCopy.pullRequestEmpty, detail: nil, icon: "arrow.triangle.branch")
      }
    }
  }

  private var linkedPanel: some View {
    Group {
      if client.linkedPullRequests.isEmpty {
        VStack(spacing: 8) {
          Spacer()
          Image(systemName: "link")
            .font(.system(size: 18))
            .foregroundStyle(palette.textMuted.opacity(0.65))
          Text(SurfaceCopy.linkedNone)
            .font(ConsoleFont.sans(13, weight: .medium))
          Text(SurfaceCopy.linkedHelp)
            .font(ConsoleFont.sans(12))
            .foregroundStyle(palette.textMuted)
            .multilineTextAlignment(.center)
            .frame(maxWidth: 240)
          Text("Link pull request unavailable here")
            .font(ConsoleFont.sans(11))
            .foregroundStyle(palette.textMuted.opacity(0.75))
            .padding(.top, 4)
          Spacer()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding(16)
      } else {
        ScrollView {
          LazyVStack(alignment: .leading, spacing: 0) {
            ForEach(client.linkedPullRequests) { row in
              VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                  Text(row.title)
                    .font(ConsoleFont.sans(13, weight: .medium))
                    .lineLimit(1)
                  Text(verbatim: "#\(row.number)")
                    .font(ConsoleFont.mono(11))
                    .foregroundStyle(palette.textMuted)
                  Spacer()
                  if !row.status.isEmpty {
                    Text(row.status)
                      .font(ConsoleFont.sans(11))
                      .foregroundStyle(palette.textMuted)
                  }
                }
                HStack(spacing: 6) {
                  Text(row.repository)
                    .lineLimit(1)
                  if !row.author.isEmpty {
                    Text("·")
                    Text(row.author)
                      .lineLimit(1)
                  }
                }
                .font(ConsoleFont.sans(11))
                .foregroundStyle(palette.textMuted)
              }
              .padding(.horizontal, 14)
              .padding(.vertical, 10)
              Rectangle().fill(palette.hairline).frame(height: 1)
            }
          }
          .padding(.bottom, 16)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
      }
    }
  }

  @ViewBuilder
  private var browserPanel: some View {
    VStack(spacing: 0) {
      HStack(spacing: 8) {
        HStack(spacing: 6) {
          Image(systemName: "globe")
            .font(.system(size: 11))
            .foregroundStyle(palette.textMuted)
          TextField("Search or enter address", text: $browserDraft)
            .textFieldStyle(.plain)
            .font(ConsoleFont.sans(12))
            #if os(iOS)
            .textInputAutocapitalization(.never)
            .keyboardType(.URL)
            .autocorrectionDisabled()
            #endif
            .onSubmit { openBrowserDraft() }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 5)
        .background(palette.canvas)
        .overlay(RoundedRectangle(cornerRadius: 6).stroke(palette.hairlineStrong, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 6))
        Button("Go") { openBrowserDraft() }
          .buttonStyle(.plain)
          .font(ConsoleFont.sans(12, weight: .medium))
          .foregroundStyle(
            browserDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
              ? palette.textMuted.opacity(0.55) : palette.text
          )
          .padding(.horizontal, 8)
          .padding(.vertical, 4)
          .contentShape(Rectangle())
          .disabled(browserDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }
      .padding(.horizontal, 10)
      .frame(minHeight: InspectorMetrics.headerHeight)
      .background(palette.surface)
      Rectangle().fill(palette.hairline).frame(height: 1)
      if let browserURL {
        BrowserWebView(url: browserURL)
      } else {
        centeredEmpty(title: "Enter a URL to preview.", detail: nil, icon: "globe")
      }
    }
  }

  private var devicePanel: some View {
    Group {
      if client.selectedThreadId == nil {
        centeredEmpty(title: SurfaceCopy.deviceNeedsThread, detail: nil, icon: "iphone")
      } else {
        ScrollView {
          VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
              Image(systemName: "iphone")
                .font(.system(size: 15))
                .foregroundStyle(palette.textMuted)
              Text("Set up devices")
                .font(ConsoleFont.sans(15, weight: .semibold))
            }
            Text("Review what runs on this environment before using simulators and emulators.")
              .font(ConsoleFont.sans(13))
              .foregroundStyle(palette.textMuted)
            VStack(alignment: .leading, spacing: 4) {
              Text("Enable the device hub")
                .font(ConsoleFont.sans(13, weight: .medium))
              Text(SurfaceCopy.deviceHubMissing)
                .font(ConsoleFont.sans(12))
                .foregroundStyle(palette.textMuted)
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(palette.surface)
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.hairline, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 8))
          }
          .padding(16)
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
      }
    }
  }

  private func centeredEmpty(title: String, detail: String?, icon: String? = nil) -> some View {
    VStack(spacing: 8) {
      Spacer()
      if let icon {
        Image(systemName: icon)
          .font(.system(size: 18))
          .foregroundStyle(palette.textMuted.opacity(0.65))
      }
      Text(title)
        .font(ConsoleFont.sans(13, weight: .medium))
        .multilineTextAlignment(.center)
      if let detail {
        Text(detail)
          .font(ConsoleFont.sans(12))
          .foregroundStyle(palette.textMuted)
          .multilineTextAlignment(.center)
          .frame(maxWidth: 260)
      }
      Spacer()
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .padding(16)
  }

  private func openBrowserDraft() {
    let raw = browserDraft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !raw.isEmpty else { return }
    if let url = URL(string: raw), url.scheme != nil {
      browserURL = url
    } else if let url = URL(string: "https://\(raw)") {
      browserURL = url
    }
  }

  private var filesWorkspace: some View {
    Group {
      if sizeClass == .compact {
        if pane == .file, let preview = client.filePreview {
          FilePreviewPane(
            preview: preview,
            projectName: client.workspaceFolderName(),
            onBack: { client.clearFilePreview() }
          )
        } else {
          filesTree
        }
      } else {
        GeometryReader { geo in
          if let preview = client.filePreview, geo.size.width < 440 {
            FilePreviewPane(
              preview: preview,
              projectName: client.workspaceFolderName(),
              onBack: { client.clearFilePreview() }
            )
          } else {
            HStack(spacing: 0) {
              if let preview = client.filePreview {
                FilePreviewPane(preview: preview, projectName: client.workspaceFolderName())
                Rectangle().fill(palette.hairline).frame(width: 1)
              }
              filesTree
                .frame(minWidth: 200, idealWidth: 240)
            }
          }
        }
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  private var filesTree: some View {
    let searching = !fileQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    return VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 6) {
        HStack(spacing: 6) {
          Image(systemName: "magnifyingglass")
            .font(.system(size: 12))
            .foregroundStyle(palette.textMuted)
          TextField("Search files", text: $fileQuery)
            .textFieldStyle(.plain)
            .font(ConsoleFont.sans(13))
            .focused($fileSearchFocused)
            .onSubmit { Task { await client.searchFiles(fileQuery) } }
            .onChange(of: fileQuery) { _, query in
              Task { await client.searchFiles(query) }
            }
          if !fileQuery.isEmpty {
            Button {
              fileQuery = ""
            } label: {
              Image(systemName: "xmark.circle.fill")
                .font(.system(size: 12))
                .foregroundStyle(palette.textMuted.opacity(0.7))
            }
            .buttonStyle(.plain)
            .help("Clear search")
          }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 6)
        .background(palette.surface)
        .overlay(
          RoundedRectangle(cornerRadius: 8)
            .stroke(fileSearchFocused ? palette.ember.opacity(0.55) : palette.hairlineStrong, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 8))
        Button {
          Task { await refreshFileTree() }
        } label: {
          Image(systemName: "arrow.clockwise")
            .font(.system(size: 12))
            .frame(width: 24, height: 24)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(palette.textMuted)
        .help("Refresh files")
        if !searching {
          Button {
            Task { await toggleAllFolders() }
          } label: {
            Image(systemName: expandedFolders.isEmpty ? "chevron.up.chevron.down" : "rectangle.compress.vertical")
              .font(.system(size: 11))
              .frame(width: 24, height: 24)
              .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .foregroundStyle(palette.textMuted)
          .help(expandedFolders.isEmpty ? "Expand all folders" : "Collapse all folders")
        }
      }
      .padding(.horizontal, 10)
      .padding(.vertical, 8)
      if searching && visibleFileRows.isEmpty {
        centeredEmpty(title: "No matching files", detail: nil, icon: "magnifyingglass")
      } else {
        ScrollView {
          LazyVStack(alignment: .leading, spacing: 1) {
            ForEach(visibleFileRows) { row in
              fileRow(row)
            }
          }
          .padding(.vertical, 4)
          .padding(.bottom, 12)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }

  private var visibleFileRows: [VisibleFileRow] {
    let searching = !fileQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    let roots = searching ? client.files : (client.fileChildren[""] ?? client.files)
    var rows: [VisibleFileRow] = []
    func walk(_ entries: [FileEntry], depth: Int) {
      for entry in entries {
        rows.append(VisibleFileRow(entry: entry, depth: depth))
        if !searching, entry.isDirectory, expandedFolders.contains(entry.path) {
          walk(client.fileChildren[entry.path] ?? [], depth: depth + 1)
        }
      }
    }
    walk(roots, depth: 0)
    return rows
  }

  private func fileRow(_ row: VisibleFileRow) -> some View {
    let entry = row.entry
    let searching = !fileQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    return FileTreeRow(
      entry: entry,
      depth: row.depth,
      expanded: expandedFolders.contains(entry.path),
      selected: isSelectedFile(entry),
      searching: searching
    ) {
      if entry.isDirectory {
        toggleFolder(entry.path)
      } else {
        Task { await client.openFile(path: entry.path) }
      }
    }
  }

  private func isSelectedFile(_ entry: FileEntry) -> Bool {
    guard !entry.isDirectory, let previewPath = client.filePreview?.path else { return false }
    return normalizePath(previewPath) == normalizePath(entry.path)
  }

  private func normalizePath(_ path: String) -> String {
    path
      .split(separator: "/", omittingEmptySubsequences: true)
      .filter { $0 != "." }
      .joined(separator: "/")
  }

  private func toggleFolder(_ path: String) {
    if expandedFolders.contains(path) {
      expandedFolders.remove(path)
    } else {
      expandedFolders.insert(path)
      Task { await client.loadFileChildren(directory: path) }
    }
  }

  private func toggleAllFolders() async {
    if expandedFolders.isEmpty {
      await client.loadFiles(directory: "")
      for entry in client.files where entry.isDirectory && entry.name != "node_modules" {
        expandedFolders.insert(entry.path)
        await client.loadFileChildren(directory: entry.path)
      }
    } else {
      expandedFolders.removeAll()
    }
  }

  private func refreshFileTree() async {
    await client.loadFiles(directory: "")
    for path in expandedFolders {
      await client.loadFileChildren(directory: path)
    }
    if !fileQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      await client.searchFiles(fileQuery)
    }
  }
}

private struct FileTreeRow: View {
  let entry: FileEntry
  let depth: Int
  let expanded: Bool
  let selected: Bool
  var searching: Bool = false
  let action: () -> Void
  @Environment(\.consolePalette) private var palette
  @State private var hovered = false

  private var parentPath: String? {
    guard searching else { return nil }
    let normalized = entry.path
      .split(separator: "/", omittingEmptySubsequences: true)
      .filter { $0 != "." }
    guard normalized.count > 1 else { return nil }
    return normalized.dropLast().joined(separator: "/")
  }

  var body: some View {
    Button(action: action) {
      HStack(spacing: 6) {
        if entry.isDirectory {
          Image(systemName: expanded ? "chevron.down" : "chevron.right")
            .font(.system(size: 9, weight: .semibold))
            .foregroundStyle(palette.textMuted)
            .frame(width: 16, alignment: .center)
        } else {
          FileGlyph(name: entry.name, isDirectory: false)
            .frame(width: 16, alignment: .center)
        }
        Text(entry.name)
          .font(ConsoleFont.sans(13, weight: selected ? .medium : .regular))
          .lineLimit(1)
          .truncationMode(.tail)
          .layoutPriority(1)
        if let parentPath {
          Text(parentPath)
            .font(ConsoleFont.sans(11))
            .foregroundStyle(palette.textMuted.opacity(0.75))
            .lineLimit(1)
            .truncationMode(.head)
        }
        Spacer(minLength: 4)
      }
      .padding(.leading, CGFloat(8 + depth * 12))
      .padding(.trailing, 10)
      .padding(.vertical, 5)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(
        selected
          ? palette.sidebarRowSelected
          : (hovered ? palette.sidebarRowSelected.opacity(0.45) : Color.clear)
      )
      .clipShape(RoundedRectangle(cornerRadius: 6))
      .padding(.horizontal, 6)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .onHover { hovered = $0 }
  }
}

private struct SubagentRow: View {
  let agent: ThreadShell
  let action: () -> Void
  @Environment(\.consolePalette) private var palette
  @State private var hovered = false

  private var isRunning: Bool {
    ["preparing", "queued", "starting", "running"].contains(agent.status)
  }

  private var isDone: Bool {
    agent.settledAt != nil || ["completed", "succeeded", "done", "idle"].contains(agent.status)
  }

  private var statusColor: Color {
    if isRunning { return palette.ember }
    if isDone { return Color(hex: 0x3F7A3A) }
    return palette.textMuted.opacity(0.45)
  }

  private var detailText: String? {
    if let message = agent.latestVisibleMessage, !message.isEmpty { return message }
    if let path = agent.worktreePath, !path.isEmpty {
      return path.split(separator: "/").last.map(String.init) ?? path
    }
    if !agent.status.isEmpty { return agent.status.capitalized }
    return nil
  }

  var body: some View {
    Button(action: action) {
      HStack(spacing: 10) {
        Circle()
          .fill(statusColor)
          .frame(width: 6, height: 6)
        VStack(alignment: .leading, spacing: 2) {
          Text(agent.title)
            .font(ConsoleFont.sans(13, weight: .medium))
            .foregroundStyle(palette.text)
            .lineLimit(1)
          if let detailText {
            Text(detailText)
              .font(ConsoleFont.sans(11))
              .foregroundStyle(palette.textMuted)
              .lineLimit(1)
          }
        }
        Spacer(minLength: 8)
        if isRunning {
          Text(agent.status.capitalized)
            .font(ConsoleFont.sans(11))
            .foregroundStyle(palette.ember)
        }
        Image(systemName: "chevron.right")
          .font(.system(size: 10, weight: .semibold))
          .foregroundStyle(palette.textMuted.opacity(0.55))
      }
      .padding(.horizontal, 14)
      .padding(.vertical, 10)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(hovered ? palette.sidebarRowSelected.opacity(0.45) : Color.clear)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .onHover { hovered = $0 }
  }
}

struct VisibleFileRow: Identifiable {
  var entry: FileEntry
  var depth: Int
  var id: String { "\(entry.path)#\(depth)" }
}

struct FileGlyph: View {
  let name: String
  let isDirectory: Bool
  @Environment(\.consolePalette) private var palette

  var body: some View {
    if isDirectory {
      Image(systemName: "chevron.right")
        .font(.system(size: 9, weight: .semibold))
        .foregroundStyle(palette.textMuted)
    } else if isImage {
      Image(systemName: "photo")
        .font(.system(size: 9))
        .foregroundStyle(Color(red: 0.45, green: 0.42, blue: 0.72))
    } else {
      Text(badge)
        .font(.system(size: 7.5, weight: .bold, design: .rounded))
        .foregroundStyle(tint)
        .lineLimit(1)
    }
  }

  private var ext: String {
    (name as NSString).pathExtension.lowercased()
  }

  private var isImage: Bool {
    ["png", "jpg", "jpeg", "svg", "webp", "gif", "ico"].contains(ext)
  }

  private var badge: String {
    switch ext {
    case "json": return "{}"
    case "md", "markdown": return "MD"
    case "ts", "tsx": return "TS"
    case "js", "jsx", "mjs", "cjs": return "JS"
    case "swift": return "SW"
    case "py": return "PY"
    case "rs": return "RS"
    case "go": return "GO"
    case "sh", "zsh", "bash": return "SH"
    case "yml", "yaml": return "YL"
    case "toml": return "TM"
    case "css", "scss": return "#"
    case "html", "htm": return "<>"
    case "sql": return "DB"
    default: return "·"
    }
  }

  private var tint: Color {
    switch ext {
    case "json": return Color(red: 0.85, green: 0.55, blue: 0.12)
    case "md", "markdown": return Color(red: 0.25, green: 0.48, blue: 0.78)
    case "ts", "tsx": return Color(red: 0.18, green: 0.45, blue: 0.78)
    case "js", "jsx", "mjs", "cjs": return Color(red: 0.78, green: 0.62, blue: 0.12)
    case "swift": return Color(red: 0.82, green: 0.36, blue: 0.18)
    case "py": return Color(red: 0.26, green: 0.52, blue: 0.44)
    case "rs": return Color(red: 0.70, green: 0.34, blue: 0.22)
    case "go": return Color(red: 0.15, green: 0.55, blue: 0.66)
    case "sh", "zsh", "bash": return Color(red: 0.36, green: 0.52, blue: 0.32)
    case "yml", "yaml": return Color(red: 0.62, green: 0.34, blue: 0.56)
    case "toml": return Color(red: 0.48, green: 0.44, blue: 0.40)
    case "css", "scss": return Color(red: 0.28, green: 0.42, blue: 0.76)
    case "html", "htm": return Color(red: 0.80, green: 0.38, blue: 0.18)
    case "sql": return Color(red: 0.24, green: 0.48, blue: 0.62)
    default: return palette.textMuted
    }
  }
}

struct FilePreviewPane: View {
  let preview: FilePreview
  var projectName: String = "workspace"
  var onBack: (() -> Void)?
  @Environment(\.consolePalette) private var palette
  @State private var wrapLines: Bool
  @State private var renderMarkdown: Bool
  @State private var copied = false
  @State private var copyResetTask: Task<Void, Never>?

  init(preview: FilePreview, projectName: String = "workspace", onBack: (() -> Void)? = nil) {
    self.preview = preview
    self.projectName = projectName
    self.onBack = onBack
    let lower = (preview.path.split(separator: "/").last.map(String.init) ?? preview.path).lowercased()
    let markdown = lower.hasSuffix(".md") || lower.hasSuffix(".markdown")
    _renderMarkdown = State(initialValue: markdown)
    _wrapLines = State(initialValue: !Self.hasWideMarkdownTable(preview.contents, isMarkdown: markdown))
  }

  private var isMarkdown: Bool {
    let lower = fileName.lowercased()
    return lower.hasSuffix(".md") || lower.hasSuffix(".markdown")
  }

  private var showingRendered: Bool {
    isMarkdown && renderMarkdown
  }

  private var gutterWidth: CGFloat {
    let digits = max(2, String(lines.count).count)
    return CGFloat(digits) * 7.5 + 4
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 4) {
        if let onBack {
          Button(action: onBack) {
            Image(systemName: "chevron.left")
              .font(.system(size: 11, weight: .semibold))
              .frame(width: 24, height: 24)
              .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .foregroundStyle(palette.text)
          .help("Back to files")
          .accessibilityLabel("Back to files")
        }
        HStack(spacing: 5) {
          Text(projectName)
            .foregroundStyle(palette.textMuted)
            .lineLimit(1)
          Text("›")
            .foregroundStyle(palette.textMuted)
          Text(fileName)
            .font(ConsoleFont.sans(12, weight: .medium))
            .lineLimit(1)
            .truncationMode(.middle)
            .layoutPriority(1)
        }
        Spacer(minLength: 4)
        if isMarkdown {
          Button {
            renderMarkdown.toggle()
          } label: {
            Image(systemName: renderMarkdown ? "chevron.left.forwardslash.chevron.right" : "doc.richtext")
              .font(.system(size: 11))
              .foregroundStyle(palette.text)
              .frame(width: 24, height: 24)
              .background(renderMarkdown ? Color.clear : palette.sidebarRowSelected)
              .clipShape(RoundedRectangle(cornerRadius: 5))
              .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .help(renderMarkdown ? "View raw Markdown" : "View rendered Markdown")
        }
        if !showingRendered {
          Button {
            wrapLines.toggle()
          } label: {
            Image(systemName: "text.alignleft")
              .font(.system(size: 11))
              .foregroundStyle(wrapLines ? palette.text : palette.textMuted)
              .frame(width: 24, height: 24)
              .background(wrapLines ? palette.sidebarRowSelected : Color.clear)
              .clipShape(RoundedRectangle(cornerRadius: 5))
              .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .help(wrapLines ? "Disable line wrapping" : "Enable line wrapping")
        }
        Rectangle()
          .fill(palette.hairline)
          .frame(width: 1, height: 14)
          .padding(.horizontal, 2)
        Button {
          copyText(preview.contents)
          copied = true
          copyResetTask?.cancel()
          copyResetTask = Task {
            try? await Task.sleep(for: .seconds(1.5))
            guard !Task.isCancelled else { return }
            copied = false
          }
        } label: {
          Image(systemName: copied ? "checkmark" : "doc.on.doc")
            .font(.system(size: 11))
            .foregroundStyle(copied ? Color(hex: 0x3F7A3A) : palette.textMuted)
            .frame(width: 24, height: 24)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(copied ? "Copied" : "Copy file")
        .accessibilityLabel(copied ? "Copied" : "Copy file")
      }
      .font(ConsoleFont.sans(12))
      .padding(.horizontal, onBack == nil ? 12 : 8)
      .frame(minHeight: InspectorMetrics.headerHeight)
      Rectangle().fill(palette.hairline).frame(height: 1)
      if showingRendered {
        ScrollView {
          MarkdownLite(text: preview.contents, compact: true)
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(palette.canvas)
      } else {
        ScrollView(wrapLines ? .vertical : [.horizontal, .vertical]) {
          VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(lines.enumerated()), id: \.offset) { index, line in
              HStack(alignment: .top, spacing: 10) {
                Text(verbatim: "\(index + 1)")
                  .font(ConsoleFont.mono(11))
                  .monospacedDigit()
                  .foregroundStyle(palette.textMuted.opacity(0.65))
                  .frame(width: gutterWidth, alignment: .trailing)
                highlighted(line)
                  .font(ConsoleFont.mono(12))
                  .textSelection(.enabled)
                  .fixedSize(horizontal: !wrapLines, vertical: false)
              }
              .padding(.vertical, 1)
              .padding(.horizontal, 10)
              .frame(maxWidth: .infinity, alignment: .leading)
            }
          }
          .padding(.top, 6)
          .padding(.bottom, 14)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .clipped()
      }
    }
    .frame(minWidth: 220, maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .background(showingRendered ? palette.canvas : palette.codeSlab)
    .onChange(of: preview.path) { _, _ in
      renderMarkdown = isMarkdown
      wrapLines = !Self.hasWideMarkdownTable(preview.contents, isMarkdown: isMarkdown)
      copied = false
      copyResetTask?.cancel()
    }
    .onDisappear {
      copyResetTask?.cancel()
    }
  }

  private var fileName: String {
    preview.path.split(separator: "/").last.map(String.init) ?? preview.path
  }

  private var fileExt: String {
    (fileName as NSString).pathExtension.lowercased()
  }

  private var lines: [String] {
    preview.contents.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
  }

  private static func hasWideMarkdownTable(_ contents: String, isMarkdown: Bool) -> Bool {
    guard isMarkdown else { return false }
    return contents.split(separator: "\n").contains { raw in
      let line = raw.trimmingCharacters(in: .whitespaces)
      guard line.hasPrefix("|") else { return false }
      if line.contains("---") && line.count > 40 { return true }
      return line.count > 72
    }
  }

  private func highlighted(_ line: String) -> Text {
    let trimmed = line.drop(while: { $0 == " " || $0 == "\t" })
    switch fileExt {
    case "json":
      return jsonLine(line)
    case "md", "markdown":
      if trimmed.hasPrefix("#") {
        return Text(line).foregroundStyle(Color(hex: 0x2D5F7C)).bold()
      }
      if trimmed.hasPrefix("```") || trimmed.hasPrefix("|") {
        return Text(line).foregroundStyle(palette.textMuted)
      }
      return Text(line).foregroundStyle(palette.text)
    case "swift", "ts", "tsx", "js", "jsx", "mjs", "cjs", "rs", "go":
      if trimmed.hasPrefix("//") {
        return Text(line).foregroundStyle(palette.textMuted)
      }
      return codeLine(line, commentPrefix: "//")
    case "py", "sh", "zsh", "bash", "yml", "yaml", "toml":
      if trimmed.hasPrefix("#") {
        return Text(line).foregroundStyle(palette.textMuted)
      }
      return codeLine(line, commentPrefix: "#")
    default:
      return Text(line).foregroundStyle(palette.text)
    }
  }

  private func codeLine(_ line: String, commentPrefix: String) -> Text {
    if let range = line.range(of: commentPrefix),
      !line[..<range.lowerBound].contains("\"") && !line[..<range.lowerBound].contains("'")
    {
      return Text(String(line[..<range.lowerBound])).foregroundStyle(palette.text)
        + Text(String(line[range.lowerBound...])).foregroundStyle(palette.textMuted)
    }
    return Text(line).foregroundStyle(palette.text)
  }

  private func jsonLine(_ line: String) -> Text {
    var result = Text("")
    var remaining = line[...]
    while !remaining.isEmpty {
      if remaining.first == "\"" {
        let rest = remaining.dropFirst()
        if let end = rest.firstIndex(of: "\"") {
          let token = remaining[...end]
          let after = remaining[remaining.index(after: end)...].drop(while: { $0 == " " })
          let isKey = after.first == ":"
          result = result + Text(String(token)).foregroundStyle(isKey ? Color(hex: 0x2D5F7C) : Color(hex: 0x4D6726))
          remaining = remaining[remaining.index(after: end)...]
          continue
        }
        result = result + Text(String(remaining)).foregroundStyle(palette.text)
        break
      }
      let nextQuote = remaining.firstIndex(of: "\"") ?? remaining.endIndex
      let chunk = remaining[..<nextQuote]
      result = result + Text(String(chunk)).foregroundStyle(palette.text)
      remaining = remaining[nextQuote...]
    }
    return result
  }
}

public struct TerminalDock: View {
  @Bindable var client: MicrocodeClient
  @Environment(\.consolePalette) private var palette

  public init(client: MicrocodeClient) {
    self.client = client
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if !client.terminalOpen && client.terminalOutput.isEmpty {
        let hasProject = client.workspaceCwd() != nil
        VStack(spacing: 10) {
          Spacer()
          Image(systemName: "terminal")
            .font(.system(size: 18))
            .foregroundStyle(palette.textMuted.opacity(0.65))
          Text(hasProject ? SurfaceCopy.terminalEmpty : SurfaceCopy.needsProject)
            .font(ConsoleFont.sans(13))
            .foregroundStyle(palette.textMuted)
            .multilineTextAlignment(.center)
          Button("New terminal") {
            Task {
              client.terminalOpen = true
              await client.openTerminal()
            }
          }
          .buttonStyle(.plain)
          .font(ConsoleFont.sans(12, weight: .medium))
          .padding(.horizontal, 12)
          .padding(.vertical, 6)
          .background(palette.surface)
          .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.hairlineStrong, lineWidth: 1))
          .clipShape(RoundedRectangle(cornerRadius: 8))
          .opacity(hasProject ? 1 : 0.5)
          .disabled(!hasProject)
          Spacer()
        }
        .padding(16)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
      } else {
        HStack(spacing: 8) {
          Image(systemName: "terminal")
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(palette.textMuted)
          Text("Terminal")
            .font(ConsoleFont.mono(11, weight: .medium))
            .foregroundStyle(palette.textMuted)
          Spacer()
          Button {
            Task { await client.sendTerminalInterrupt() }
          } label: {
            Text("^C")
              .font(ConsoleFont.mono(10.5, weight: .semibold))
              .foregroundStyle(palette.textMuted)
              .padding(.horizontal, 6)
              .padding(.vertical, 3)
              .background(palette.surface)
              .overlay(RoundedRectangle(cornerRadius: 5).stroke(palette.hairlineStrong, lineWidth: 1))
              .clipShape(RoundedRectangle(cornerRadius: 5))
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Send Ctrl-C")
          Button {
            Task { await client.clearTerminal() }
          } label: {
            Image(systemName: "trash")
              .font(.system(size: 11))
              .foregroundStyle(palette.textMuted)
              .frame(width: 24, height: 24)
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Clear terminal")
          Button {
            Task { await client.closeTerminal() }
          } label: {
            Image(systemName: "xmark")
              .font(.system(size: 11, weight: .medium))
              .foregroundStyle(palette.textMuted)
              .frame(width: 24, height: 24)
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Close terminal")
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 5)
        .background(palette.sidebar)
        Rectangle().fill(palette.hairline).frame(height: 1)

        GeometryReader { termProxy in
          ScrollViewReader { proxy in
            ScrollView {
              VStack(alignment: .leading, spacing: 0) {
                Text(renderedTerminalOutput)
                  .font(ConsoleFont.mono(12))
                  .textSelection(.enabled)
                  .padding(10)
                  .frame(maxWidth: .infinity, alignment: .leading)
                Color.clear.frame(height: 1).id("terminal-bottom")
              }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .onChange(of: client.terminalOutput) { _, _ in
              proxy.scrollTo("terminal-bottom", anchor: .bottom)
            }
            .onChange(of: termProxy.size) { _, newSize in
              let cols = max(20, Int((newSize.width - 20) / 7.2))
              let rows = max(5, Int((newSize.height - 20) / 16.0))
              Task { await client.resizeTerminal(cols: cols, rows: rows) }
            }
          }
        }
        Rectangle().fill(palette.hairline).frame(height: 1)
        HStack(spacing: 6) {
          Text("›")
            .font(ConsoleFont.mono(12, weight: .semibold))
            .foregroundStyle(palette.textMuted)
          TextField("Type a command…", text: $client.terminalDraft)
            .textFieldStyle(.plain)
            .font(ConsoleFont.mono(12))
            .onSubmit { Task { await client.writeTerminal() } }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .background(palette.surface)
      }
    }
    .background(palette.canvas)
    .duoClearSideBar()
  }

  private var renderedTerminalOutput: AttributedString {
    if client.terminalOutput.isEmpty {
      var placeholder = AttributedString("Waiting for output…")
      placeholder.foregroundColor = palette.textMuted
      return placeholder
    }
    var result = AttributedString()
    for segment in AnsiParser.parse(client.terminalOutput) {
      var piece = AttributedString(segment.text)
      piece.foregroundColor = ansiColor(segment.foreground)
      result.append(piece)
    }
    return result
  }

  private func ansiColor(_ code: Int?) -> Color {
    guard let code else { return palette.text }
    switch code {
    case 30, 90: return palette.textMuted
    case 31, 91: return Color(hex: 0xD9534F)
    case 32, 92: return palette.success
    case 33, 93: return Color(hex: 0xC9912B)
    case 34, 94: return Color(hex: 0x4A82C9)
    case 35, 95: return Color(hex: 0x9E6EC9)
    case 36, 96: return Color(hex: 0x3D9999)
    case 37, 97: return palette.text
    default: return palette.text
    }
  }
}

#if os(macOS)
struct BrowserWebView: NSViewRepresentable {
  var url: URL

  func makeNSView(context: Context) -> WKWebView {
    let view = WKWebView()
    view.load(URLRequest(url: url))
    return view
  }

  func updateNSView(_ nsView: WKWebView, context: Context) {
    if nsView.url != url {
      nsView.load(URLRequest(url: url))
    }
  }
}
#elseif os(iOS)
struct BrowserWebView: UIViewRepresentable {
  var url: URL

  func makeUIView(context: Context) -> WKWebView {
    let view = WKWebView()
    view.load(URLRequest(url: url))
    return view
  }

  func updateUIView(_ uiView: WKWebView, context: Context) {
    if uiView.url != url {
      uiView.load(URLRequest(url: url))
    }
  }
}
#endif

public struct SettingsPlaceholderView: View {
  public init() {}
  public var body: some View {
    SettingsView(client: nil, preference: .constant(.system), onClose: {})
  }
}
