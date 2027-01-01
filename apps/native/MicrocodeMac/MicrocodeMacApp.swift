import MicrocodeCore
import MicrocodeUI
import SwiftUI

@main
struct MicrocodeMacApp: App {
  @State private var client = MicrocodeMacApp.makeClient()
  @AppStorage("microcode.colorScheme") private var schemeRaw = ConsoleColorSchemePreference.system.rawValue

  private static func makeClient() -> MicrocodeClient {
    #if DEBUG
    // Avoid macOS keychain prompts when launching unsigned dev builds with an explicit pairing URL.
    if let url = ProcessInfo.processInfo.environment["MICROCODE_PAIR_URL"], !url.isEmpty {
      return MicrocodeClient(presentation: .mac, store: MemoryCredentialStore())
    }
    #endif
    return MicrocodeClient(presentation: .mac)
  }

  init() {
    FontRegistration.registerBundledFonts()
  }

  var body: some Scene {
    WindowGroup(ProductIdentity.appDisplayName) {
      ConsoleRoot(preference: ConsoleColorSchemePreference(rawValue: schemeRaw) ?? .system) {
        MacRootView(client: client, schemeRaw: $schemeRaw)
          .navigationTitle(ProductIdentity.appDisplayName)
      }
    }
    .defaultSize(width: 1280, height: 840)
    .windowStyle(.hiddenTitleBar)
    .commands {
      MacWorkspaceCommands(client: client)
    }

    Settings {
      ConsoleRoot(preference: ConsoleColorSchemePreference(rawValue: schemeRaw) ?? .system) {
        MacSettingsSceneView(client: client, schemeRaw: $schemeRaw)
      }
      .frame(minWidth: 760, idealWidth: 960, minHeight: 520, idealHeight: 680)
    }
  }
}

private struct MacSettingsSceneView: View {
  let client: MicrocodeClient
  @Binding var schemeRaw: String
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    SettingsView(
      client: client,
      preference: Binding(
        get: { ConsoleColorSchemePreference(rawValue: schemeRaw) ?? .system },
        set: { schemeRaw = $0.rawValue }
      ),
      onClose: { dismiss() },
      showsCloseButton: false
    )
  }
}

private struct MacWindowActions {
  var toggleSidebar: @MainActor () -> Void
  var toggleTerminal: @MainActor () -> Void
  var toggleRightPanel: @MainActor () -> Void
  var togglePalette: @MainActor () -> Void
  var newThread: @MainActor () -> Void
  var stopThread: @MainActor () -> Void
  var openFiles: @MainActor () -> Void
  var openDiff: @MainActor () -> Void
  var openSideChat: @MainActor () -> Void
  var toggleSideChatPlacement: @MainActor () -> Void
}

private struct MacWindowActionsKey: FocusedValueKey {
  typealias Value = MacWindowActions
}

extension FocusedValues {
  fileprivate var macWindowActions: MacWindowActions? {
    get { self[MacWindowActionsKey.self] }
    set { self[MacWindowActionsKey.self] = newValue }
  }
}

private struct MacWorkspaceCommands: Commands {
  let client: MicrocodeClient
  @FocusedValue(\.macWindowActions) private var actions
  @AppStorage("microcode.sideChatInRightPanel") private var sideChatPreferRightPanel = false

  var body: some Commands {
    CommandGroup(replacing: .newItem) {
      Button("New thread") {
        if let actions {
          actions.newThread()
        } else {
          Task { await client.startNewThread() }
        }
      }
      .keyboardShortcut("n", modifiers: [.command])
    }
    CommandGroup(before: .sidebar) {
      Button("Command palette…") { actions?.togglePalette() }
        .keyboardShortcut("k", modifiers: [.command])
        .disabled(actions == nil)
      Divider()
      Button("Toggle sidebar") { actions?.toggleSidebar() }
        .keyboardShortcut("b", modifiers: [.command])
        .disabled(actions == nil)
      Button("Toggle terminal") { actions?.toggleTerminal() }
        .keyboardShortcut("j", modifiers: [.command])
        .disabled(actions == nil)
      Button("Toggle right panel") { actions?.toggleRightPanel() }
        .keyboardShortcut("b", modifiers: [.command, .option])
        .disabled(actions == nil)
      Divider()
      Button("Open files") { actions?.openFiles() }
        .keyboardShortcut("f", modifiers: [.command, .shift])
        .disabled(actions == nil)
      Button("Open diff") { actions?.openDiff() }
        .keyboardShortcut("d", modifiers: [.command, .shift])
        .disabled(actions == nil)
      Button("Open side chat") { actions?.openSideChat() }
        .disabled(actions == nil)
      Button(sideChatPreferRightPanel ? "Show side chat beside chat" : "Show side chat in right panel") {
        actions?.toggleSideChatPlacement()
      }
      .disabled(actions == nil)
      Divider()
    }
    CommandMenu("Thread") {
      Button("Stop") {
        if let actions {
          actions.stopThread()
        } else {
          Task { await client.stopSelected() }
        }
      }
      .keyboardShortcut(".", modifiers: [.command])
      Button("New thread") {
        if let actions {
          actions.newThread()
        } else {
          Task { await client.startNewThread() }
        }
      }
      .keyboardShortcut("n", modifiers: [.command, .shift])
    }
  }
}

enum MacSurface: Equatable {
  case chat
  case pullRequests
  case issues
  case usage
}

struct MacRootView: View {
  @Bindable var client: MicrocodeClient
  @Binding var schemeRaw: String
  @State private var rightTabs: [InspectorPane] = []
  @State private var rightActive: InspectorPane?
  @State private var rightPanelOpen = false
  @State private var sideChatOpen = false
  @AppStorage("microcode.sideChatInRightPanel") private var sideChatPreferRightPanel = false
  @AppStorage("microcode.sideChatWidth") private var sideChatWidthStorage: Double = 390
  @State private var terminalOpen = false
  @State private var paletteOpen = false
  @State private var settingsOpen = false
  @State private var connectSheetOpen = false
  @State private var splash = true
  @State private var surface: MacSurface = .chat
  @State private var sidebarVisible = true
  @State private var windowWidth: CGFloat = 0
  @State private var contentWidth: CGFloat = 0
  @Environment(\.consolePalette) private var palette

  private enum SplitMetrics {
    static let sideChatAreaMinWidth: CGFloat = 720
    static let sideChatWindowMinWidth: CGFloat = 920
    static let mainChatMinWidth: CGFloat = 360
    static let sideChatMinWidth: CGFloat = 320
    static let sideChatMaxWidth: CGFloat = 560
    static let rightPanelDefaultMinWidth: CGFloat = 280
    static let rightPanelPreviewMinWidth: CGFloat = 380
  }

  private var isSideChatActive: Bool {
    sideChatOpen || client.sideChatThreadId != nil
  }

  private var reservedRightPanelWidth: CGFloat {
    guard rightPanelOpen, rightTabs.isEmpty || rightTabs.contains(where: { $0 != .sideChat }) else {
      return 0
    }
    let panelWidth = client.filePreview == nil
      ? SplitMetrics.rightPanelDefaultMinWidth
      : SplitMetrics.rightPanelPreviewMinWidth
    return panelWidth + 1
  }

  private var canShowSideChatSplit: Bool {
    guard !sideChatPreferRightPanel else { return false }
    if contentWidth <= 0 && windowWidth <= 0 { return true }
    let effectiveChatArea = contentWidth - reservedRightPanelWidth
    let wideEnoughArea = effectiveChatArea >= SplitMetrics.sideChatAreaMinWidth
    let wideEnoughWindow = windowWidth >= SplitMetrics.sideChatWindowMinWidth
    return wideEnoughArea && (wideEnoughWindow || !sidebarVisible)
  }

  private var showsSideChatSplit: Bool {
    surface == .chat && isSideChatActive && canShowSideChatSplit
  }

  var body: some View {
    Group {
      if splash && client.phase != .live {
        SplashView()
      } else if client.phase == .live || client.phase == .offline {
        if client.showWelcome {
          WelcomeView(client: client) {}
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(palette.canvas)
        } else {
          workspace
        }
      } else {
        ZStack {
          palette.canvas.ignoresSafeArea()
          PairingView(client: client)
        }
      }
    }
    .task {
      await client.restoreIfPossible()
      #if DEBUG
      if client.phase != .live,
        let url = ProcessInfo.processInfo.environment["MICROCODE_PAIR_URL"],
        !url.isEmpty
      {
        await client.pair(pairingURL: url)
      }
      #endif
      try? await Task.sleep(for: .milliseconds(700))
      splash = false
    }
    .onOpenURL { url in
      if url.scheme?.lowercased().hasPrefix("microcode") == true,
        url.host?.lowercased() == "oauth-callback"
      {
        return
      }
      Task { await client.pair(pairingURL: url.absoluteString) }
    }
  }

  private var workspace: some View {
    HStack(spacing: 0) {
      if sidebarVisible {
        ThreadListView(
          client: client,
          onSelect: { id in
            surface = .chat
            Task { await client.openThread(id) }
          },
          onNewThread: startNewThread,
          onOpenPalette: { togglePalette() },
          onOpenSettings: { openSettingsOverlay() },
          onOpenPullRequests: { surface = .pullRequests },
          onOpenIssues: { surface = .issues },
          onOpenUsage: { surface = .usage },
          onOpenConnect: { openConnectSheet() }
        )
        .frame(width: 260)
        .frame(maxHeight: .infinity)
        Rectangle()
          .fill(palette.hairline)
          .frame(width: 1)
          .ignoresSafeArea(.container, edges: .top)
      }
      VStack(spacing: 0) {
        chromeBar
        Rectangle().fill(palette.hairline).frame(height: 1)
        HStack(spacing: 0) {
          mainPane
            .frame(minWidth: SplitMetrics.mainChatMinWidth, maxWidth: .infinity, maxHeight: .infinity)
          if rightPanelOpen {
            Rectangle().fill(palette.hairline).frame(width: 1)
            rightPane
              .frame(
                minWidth: client.filePreview == nil
                  ? SplitMetrics.rightPanelDefaultMinWidth
                  : SplitMetrics.rightPanelPreviewMinWidth,
                idealWidth: client.filePreview == nil ? 340 : 460,
                maxWidth: client.filePreview == nil ? 380 : 500
              )
              .frame(maxHeight: .infinity)
          }
        }
        if terminalOpen {
          Rectangle().fill(palette.hairline).frame(height: 1)
          TerminalDock(client: client)
            .frame(height: 180)
        }
      }
      .onGeometryChange(for: CGFloat.self) { proxy in
        proxy.size.width
      } action: { width in
        if abs(width - contentWidth) > 1 { contentWidth = width }
      }
      .ignoresSafeArea(.container, edges: .top)
    }
    .onGeometryChange(for: CGFloat.self) { proxy in
      proxy.size.width
    } action: { width in
      if abs(width - windowWidth) > 1 { windowWidth = width }
    }
    .background(palette.canvas)
    .overlay { overlays }
    .sheet(isPresented: $connectSheetOpen) {
      MicrocodeConnectAccountSheet(client: client, onDismiss: { connectSheetOpen = false })
    }
    .focusedSceneValue(\.macWindowActions, windowActions)
    .onChange(of: client.filePreview) { _, preview in
      if preview != nil {
        openRightTab(.files)
      }
    }
    .onChange(of: client.sideChatThreadId) { oldId, newId in
      if let newId, !newId.isEmpty {
        sideChatOpen = true
        syncSideChatPlacement()
      } else if oldId != nil {
        closeSideChat()
      }
    }
    .onChange(of: client.selectedThreadId) { oldId, newId in
      if oldId != newId, client.sideChatThreadId == nil {
        closeSideChat()
      }
    }
    .onChange(of: rightActive) { _, active in
      if active == .sideChat {
        sideChatOpen = true
        if canShowSideChatSplit {
          surface = .chat
          removeSideChatTab(collapseIfEmpty: true)
        }
      }
    }
    .onChange(of: rightTabs) { oldTabs, newTabs in
      if oldTabs.contains(.sideChat), !newTabs.contains(.sideChat), !canShowSideChatSplit {
        // Closed via the right-panel tab button or pane close/delete while docked.
        sideChatOpen = false
        if newTabs.isEmpty {
          rightPanelOpen = false
          rightActive = nil
        }
      }
    }
    .onChange(of: canShowSideChatSplit) { _, _ in
      syncSideChatPlacement()
    }
  }

  private var chromeBar: some View {
    HStack(spacing: 4) {
      MacChromeIconButton(
        systemImage: "sidebar.left",
        isActive: sidebarVisible,
        tooltip: sidebarVisible ? "Hide sidebar (⌘B)" : "Show sidebar (⌘B)"
      ) {
        sidebarVisible.toggle()
      }
      Spacer()
      MacChromeIconButton(
        systemImage: "bubble.left.and.bubble.right",
        isActive: isSideChatActive,
        tooltip: isSideChatActive
          ? "Close side chat"
          : (client.canOpenSideChat ? "Open side chat" : SurfaceCopy.sideChatUnavailable)
      ) {
        if isSideChatActive {
          closeSideChatAndDeleteIfUnused()
        } else {
          openSideChat()
        }
      }
      MacChromeIconButton(
        systemImage: "terminal",
        isActive: terminalOpen,
        tooltip: terminalOpen ? "Hide terminal (⌘J)" : "Show terminal (⌘J)"
      ) {
        terminalOpen.toggle()
      }
      MacChromeIconButton(
        systemImage: "sidebar.right",
        isActive: rightPanelOpen,
        tooltip: rightPanelOpen ? "Hide right panel (⌘⌥B)" : "Show right panel (⌘⌥B)"
      ) {
        toggleRightPanel()
      }
    }
    .padding(.leading, sidebarVisible ? 10 : 78)
    .padding(.trailing, 10)
    .frame(height: 36)
    .background(palette.canvas)
  }

  @ViewBuilder
  private var mainPane: some View {
    switch surface {
    case .chat:
      HStack(spacing: 0) {
        ChatWorkspaceView(client: client, showsHeader: true)
          .frame(minWidth: SplitMetrics.mainChatMinWidth, maxWidth: .infinity, maxHeight: .infinity)
        if showsSideChatSplit {
          SideChatResizeHandle(
            width: Binding(
              get: { CGFloat(sideChatWidthStorage) },
              set: { sideChatWidthStorage = Double($0) }
            ),
            minWidth: SplitMetrics.sideChatMinWidth,
            maxWidth: SplitMetrics.sideChatMaxWidth,
            defaultWidth: 390
          )
          SideChatPane(client: client, compact: false, onCloseTab: { closeSideChat() })
            .frame(
              width: min(max(CGFloat(sideChatWidthStorage), SplitMetrics.sideChatMinWidth), SplitMetrics.sideChatMaxWidth)
            )
            .frame(maxHeight: .infinity)
        }
      }
    case .pullRequests:
      VStack(alignment: .leading, spacing: 0) {
        surfaceHeader(title: "Pull requests")
        Rectangle().fill(palette.hairline).frame(height: 1)
        PullRequestsList(client: client)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    case .issues:
      VStack(alignment: .leading, spacing: 0) {
        surfaceHeader(title: "Issues")
        Rectangle().fill(palette.hairline).frame(height: 1)
        IssuesListView(client: client)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    case .usage:
      VStack(alignment: .leading, spacing: 0) {
        surfaceHeader(title: "Usage")
        Rectangle().fill(palette.hairline).frame(height: 1)
        UsageConsentView(
          onAllow: { surface = .chat },
          onDeny: { surface = .chat }
        )
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
  }

  private func surfaceHeader(title: String) -> some View {
    HStack(spacing: 8) {
      MacBackButton {
        surface = .chat
      }
      Text("/")
        .font(ConsoleFont.sans(13))
        .foregroundStyle(palette.textMuted)
      Text(title)
        .font(ConsoleFont.sans(13, weight: .medium))
        .lineLimit(1)
      Spacer()
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 10)
    .background(palette.canvas)
  }

  @ViewBuilder
  private var rightPane: some View {
    if rightTabs.isEmpty {
      RightPanelChooser(client: client, onClose: { rightPanelOpen = false }) { pane in
        openRightTab(pane)
      }
    } else {
      RightPanelTabs(
        client: client,
        tabs: $rightTabs,
        active: $rightActive,
        onAdd: { rightActive = nil }
      )
    }
  }

  private func openRightTab(_ pane: InspectorPane) {
    let tab = pane == .file ? .files : pane
    if tab == .sideChat {
      openSideChat()
      return
    }
    rightPanelOpen = true
    if rightTabs.contains(.file) {
      rightTabs.removeAll { $0 == .file }
      if !rightTabs.contains(.files) { rightTabs.append(.files) }
    }
    if !rightTabs.contains(tab) { rightTabs.append(tab) }
    rightActive = tab
  }

  private func openSideChat() {
    sideChatOpen = true
    if canShowSideChatSplit {
      surface = .chat
      removeSideChatTab(collapseIfEmpty: true)
    } else {
      rightPanelOpen = true
      if !rightTabs.contains(.sideChat) { rightTabs.append(.sideChat) }
      rightActive = .sideChat
    }
  }

  private func closeSideChat() {
    sideChatOpen = false
    removeSideChatTab(collapseIfEmpty: true)
  }

  private func closeSideChatAndDeleteIfUnused() {
    Task {
      await client.closeSideChat(deleteIfUnused: true)
      closeSideChat()
    }
  }

  private func toggleSideChatPlacement() {
    sideChatPreferRightPanel.toggle()
    syncSideChatPlacement(activateIfAdded: true)
  }

  private func removeSideChatTab(collapseIfEmpty: Bool) {
    guard rightTabs.contains(.sideChat) else { return }
    rightTabs.removeAll { $0 == .sideChat }
    if rightActive == .sideChat {
      rightActive = rightTabs.last
    }
    if collapseIfEmpty && rightTabs.isEmpty {
      rightPanelOpen = false
      rightActive = nil
    }
  }

  private func syncSideChatPlacement(activateIfAdded: Bool = false) {
    guard isSideChatActive else { return }
    if canShowSideChatSplit {
      removeSideChatTab(collapseIfEmpty: true)
    } else {
      let added = !rightTabs.contains(.sideChat)
      if added { rightTabs.append(.sideChat) }
      if activateIfAdded || (added && rightActive == nil) {
        rightActive = .sideChat
        rightPanelOpen = true
      } else if added {
        rightPanelOpen = true
      }
    }
  }

  private func toggleRightPanel() {
    rightPanelOpen.toggle()
    if rightPanelOpen && rightTabs.isEmpty { rightActive = nil }
  }

  private func startNewThread() {
    surface = .chat
    Task { await client.startNewThread() }
  }

  private func togglePalette() {
    if paletteOpen {
      paletteOpen = false
    } else {
      settingsOpen = false
      paletteOpen = true
    }
  }

  private func openSettingsOverlay() {
    paletteOpen = false
    settingsOpen = true
  }

  private func openConnectSheet() {
    paletteOpen = false
    settingsOpen = false
    connectSheetOpen = true
  }

  private var windowActions: MacWindowActions {
    MacWindowActions(
      toggleSidebar: { sidebarVisible.toggle() },
      toggleTerminal: { terminalOpen.toggle() },
      toggleRightPanel: { toggleRightPanel() },
      togglePalette: { togglePalette() },
      newThread: { startNewThread() },
      stopThread: { Task { await client.stopSelected() } },
      openFiles: { openRightTab(.files) },
      openDiff: { openRightTab(.diff) },
      openSideChat: { openSideChat() },
      toggleSideChatPlacement: { toggleSideChatPlacement() }
    )
  }

  @ViewBuilder
  private var overlays: some View {
    if paletteOpen || settingsOpen {
      ZStack {
        Button("") {
          paletteOpen = false
          settingsOpen = false
        }
        .keyboardShortcut(.cancelAction)
        .opacity(0)
        .frame(width: 0, height: 0)
        .accessibilityHidden(true)

        if paletteOpen {
          Color.black.opacity(0.28)
            .ignoresSafeArea()
            .onTapGesture { paletteOpen = false }
          CommandPaletteView(
            client: client,
            actions: paletteActions,
            onOpenThread: { id in
              surface = .chat
              Task { await client.openThread(id) }
            },
            onDismiss: { paletteOpen = false }
          )
          .padding(16)
        } else if settingsOpen {
          Color.black.opacity(0.28)
            .ignoresSafeArea()
            .onTapGesture { settingsOpen = false }
          SettingsView(
            client: client,
            preference: Binding(
              get: { ConsoleColorSchemePreference(rawValue: schemeRaw) ?? .system },
              set: { schemeRaw = $0.rawValue }
            ),
            onClose: { settingsOpen = false }
          )
          .frame(maxWidth: 940, maxHeight: 640)
          .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
          .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
              .stroke(palette.hairlineStrong, lineWidth: 1)
          )
          .padding(24)
          .shadow(color: .black.opacity(0.22), radius: 24, y: 10)
          .onKeyPress(.escape) {
            settingsOpen = false
            return .handled
          }
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
  }

  private var paletteActions: [CommandPaletteAction] {
    [
      CommandPaletteAction(id: "new", title: "New thread", shortcut: "⌘ ⇧ N", icon: "square.and.pencil") {
        startNewThread()
      },
      CommandPaletteAction(id: "sidebar", title: sidebarVisible ? "Hide sidebar" : "Show sidebar", shortcut: "⌘ B", icon: "sidebar.left") {
        sidebarVisible.toggle()
      },
      CommandPaletteAction(id: "terminal", title: terminalOpen ? "Hide terminal" : "Show terminal", shortcut: "⌘ J", icon: "terminal") {
        terminalOpen.toggle()
      },
      CommandPaletteAction(id: "right-panel", title: rightPanelOpen ? "Hide right panel" : "Show right panel", shortcut: "⌘ ⌥ B", icon: "sidebar.right") {
        toggleRightPanel()
      },
      CommandPaletteAction(id: "files", title: "Open files", shortcut: "⌘ ⇧ F", icon: "folder") {
        openRightTab(.files)
      },
      CommandPaletteAction(id: "diff", title: "Open diff", shortcut: "⌘ ⇧ D", icon: "plusminus") {
        openRightTab(.diff)
      },
      CommandPaletteAction(id: "side-chat", title: "Open side chat", shortcut: "", icon: "bubble.left.and.bubble.right") {
        openSideChat()
      },
      CommandPaletteAction(
        id: "side-chat-placement",
        title: sideChatPreferRightPanel ? "Show side chat beside chat" : "Show side chat in right panel",
        shortcut: "",
        icon: sideChatPreferRightPanel ? "rectangle.split.2x1" : "sidebar.right"
      ) {
        toggleSideChatPlacement()
      },
      CommandPaletteAction(id: "prs", title: "Pull requests", shortcut: "", icon: "arrow.triangle.branch") {
        surface = .pullRequests
      },
      CommandPaletteAction(id: "issues", title: "Issues", shortcut: "", icon: "circle.circle") {
        surface = .issues
      },
      CommandPaletteAction(id: "usage", title: "Usage", shortcut: "", icon: "chart.bar") {
        surface = .usage
      },
      CommandPaletteAction(id: "connect", title: ProductIdentity.connectProductName, shortcut: "", icon: "cloud") {
        openConnectSheet()
      },
      CommandPaletteAction(id: "settings", title: "Open settings", shortcut: "⌘ ,", icon: "gearshape") {
        openSettingsOverlay()
      },
    ]
  }
}

private struct MacChromeIconButton: View {
  var systemImage: String
  var isActive: Bool
  var tooltip: String
  var action: () -> Void
  @State private var isHovered = false
  @Environment(\.consolePalette) private var palette

  var body: some View {
    Button(action: action) {
      Image(systemName: systemImage)
        .font(.system(size: 13, weight: .regular))
        .foregroundStyle(isActive || isHovered ? palette.text : palette.textMuted)
        .frame(width: 26, height: 26)
        .background(
          RoundedRectangle(cornerRadius: 6, style: .continuous)
            .fill(isActive ? palette.sidebarRowSelected : (isHovered ? palette.hairlineStrong.opacity(0.55) : Color.clear))
        )
        .contentShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
    }
    .buttonStyle(.plain)
    .onHover { isHovered = $0 }
    .help(tooltip)
    .accessibilityLabel(tooltip)
  }
}

private struct MacBackButton: View {
  var action: () -> Void
  @State private var isHovered = false
  @Environment(\.consolePalette) private var palette

  var body: some View {
    Button(action: action) {
      HStack(spacing: 4) {
        Image(systemName: "chevron.left")
          .font(.system(size: 11, weight: .semibold))
        Text("Back")
          .font(ConsoleFont.sans(13, weight: .medium))
      }
      .foregroundStyle(isHovered ? palette.text : palette.textMuted)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .onHover { isHovered = $0 }
  }
}
