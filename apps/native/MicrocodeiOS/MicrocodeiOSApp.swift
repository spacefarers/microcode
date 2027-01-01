import MicrocodeCore
import MicrocodeUI
import SwiftUI

@main
struct MicrocodeiOSApp: App {
  @State private var client = MicrocodeClient(presentation: .ios)
  @AppStorage("microcode.colorScheme") private var schemeRaw = ConsoleColorSchemePreference.system.rawValue

  init() {
    FontRegistration.registerBundledFonts()
  }

  var body: some Scene {
    WindowGroup {
      ConsoleRoot(preference: ConsoleColorSchemePreference(rawValue: schemeRaw) ?? .system) {
        iOSRootView(client: client, schemeRaw: $schemeRaw)
      }
    }
  }
}

struct iOSRootView: View {
  @Bindable var client: MicrocodeClient
  @Binding var schemeRaw: String
  @Environment(\.horizontalSizeClass) private var sizeClass
  @Environment(\.consolePalette) private var palette
  @State private var path: [iOSRoute] = []
  @State private var inspector: InspectorPane?
  @State private var agentsSheet = false
  @State private var inspectorSheet = false
  @State private var paletteSheet = false
  @State private var pendingAfterPalette: (() -> Void)?
  @State private var utilitySheet: iOSUtilitySheet?
  @State private var sideChatOpen = false
  @State private var chooserForced = false
  @AppStorage("microcode.sideChatWidth") private var sideChatWidthStorage: Double = 360
  @State private var tab: iOSTab = .chats
  @State private var splash = true
  @State private var terminalOpen = false
  @State private var listOpen = false
  /// Once a fold or side bar appears, later poses of the same window stay foldable.
  @State private var sawFoldable = false
  @State private var layout = WorkspaceLayout.plan(
    WorkspaceLayoutInput(width: 393, height: 852, horizontalRegular: false, foldable: false)
  )
  @State private var sideBarClearance: CGFloat = 0

  var body: some View {
    Group {
      if splash && client.phase != .live {
        SplashView()
      } else if client.phase == .live || client.phase == .offline {
        if client.showWelcome {
          WelcomeView(client: client) {}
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
      // Simulator checks can hand the app a pairing URL without the open-in-app prompt.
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
      if url.scheme?.lowercased() == ProductIdentity.oauthCallbackURL.scheme?.lowercased(),
        url.host?.lowercased() == ProductIdentity.oauthCallbackURL.host?.lowercased()
      {
        return
      }
      Task { await client.pair(pairingURL: url.absoluteString) }
    }
  }

  private var workspace: some View {
    GeometryReader { proxy in
      let plan = currentPlan(proxy)
      Group {
        switch plan.shell {
        case .compact:
          compact
        case .floatingSidebar:
          floating(plan)
        case .columns:
          split(plan)
        }
      }
      // Keep the stack full width so Duo can place the vertical bar. Content views inset themselves.
      .environment(\.duoTrailingClearance, sideBarClearance)
      .onAppear {
        rememberFold(proxy)
        layout = plan
        sideBarClearance = trailingClearance(proxy)
      }
      .onChange(of: proxy.size) { _, _ in
        rememberFold(proxy)
        sideBarClearance = trailingClearance(proxy)
      }
      .onChange(of: proxy.safeAreaInsets.trailing) { _, trailing in
        sideBarClearance = trailing
      }
      .onChange(of: plan) { _, next in
        layout = next
        adopt(next)
      }
      .sheet(isPresented: $paletteSheet, onDismiss: runPendingAfterPalette) {
        paletteSheetBody
      }
      .sheet(item: $utilitySheet) { sheet in
        utilitySheetBody(for: sheet)
      }
    }
  }

  private var compact: some View {
    NavigationStack(path: $path) {
      TabView(selection: $tab) {
        ThreadListView(
          client: client,
          onSelect: { id in
            if path.last != .thread(id) {
              path.append(.thread(id))
            }
            Task { await client.openThread(id) }
          },
          onNewThread: {
            if path.last != .thread("new") {
              path.append(.thread("new"))
            }
            Task { await client.startNewThread() }
          },
          onOpenPalette: openPalette,
          onOpenSettings: { tab = .settings },
          onOpenPullRequests: { openUtility(.pullRequests) },
          onOpenIssues: { openUtility(.issues) },
          onOpenUsage: { openUtility(.usage) },
          onOpenConnect: { openUtility(.connect) }
        )
        .tabItem { Label("Chats", systemImage: "bubble.left.and.bubble.right") }
        .tag(iOSTab.chats)
        SettingsView(
          client: client,
          preference: Binding(
            get: { ConsoleColorSchemePreference(rawValue: schemeRaw) ?? .system },
            set: { schemeRaw = $0.rawValue }
          ),
          onClose: {},
          showsCloseButton: false
        )
        .tabItem { Label("Settings", systemImage: "gearshape") }
        .tag(iOSTab.settings)
      }
      .navigationDestination(for: iOSRoute.self) { route in
        switch route {
        case .thread:
          compactChat
            .environment(\.duoTrailingClearance, sideBarClearance)
        case .files:
          InspectorView(client: client, pane: .files)
        case .git:
          InspectorView(client: client, pane: .git)
        case .agents:
          InspectorView(client: client, pane: .agents)
        case .file:
          InspectorView(client: client, pane: .file)
        case .sideChat:
          SideChatPane(
            client: client,
            compact: true,
            onCloseTab: {
              sideChatOpen = false
              path.removeAll { $0 == .sideChat }
            }
          )
        }
      }
    }
    .onAppear { syncCompactPath() }
    .onChange(of: client.selectedThreadId) { _, _ in
      syncCompactPath()
    }
    .onChange(of: client.filePreview) { _, preview in
      if preview != nil, path.last != .file {
        path.append(.file)
      }
    }
    .onChange(of: path) { oldPath, newPath in
      if oldPath.contains(.file), !newPath.contains(.file) {
        client.clearFilePreview()
      }
    }
  }

  private var compactChat: some View {
    VStack(spacing: 0) {
      ChatWorkspaceView(client: client, compact: true)
      if terminalOpen {
        TerminalDock(client: client).frame(height: 140)
      }
    }
    .toolbar { compactTools }
    .environment(\.duoTrailingClearance, sideBarClearance)
  }

  private func floating(_ plan: WorkspaceLayoutPlan) -> some View {
    NavigationStack {
      chatStage(plan, compact: false, showsTools: false)
        .overlay(alignment: .leading) {
          floatingListOverlay(width: plan.listWidth, isOpen: listOpen)
        }
        .toolbar { floatingTools }
        .navigationBarTitleDisplayMode(.inline)
    }
    .sheet(isPresented: $agentsSheet) {
      agentsSheetBody
    }
    .sheet(isPresented: $inspectorSheet, onDismiss: handleInspectorSheetDismiss) {
      inspectorSheetBody
    }
    .onChange(of: client.filePreview) { _, preview in
      if preview != nil {
        inspector = .files
        inspectorSheet = true
      }
    }
  }

  private func split(_ plan: WorkspaceLayoutPlan) -> some View {
    let sideBySide = sideChatOpen && (plan.sideChatBesideMain || plan.collapseListForSideChat)
    let toolOpen =
      ((inspector != nil && !(sideBySide && inspector == .sideChat)) || chooserForced)
      && plan.inspectorBesideChat
      && !inspectorSheet
    let showFixedSidebar = plan.listGap > 0 || !sideBySide
    let showDrawerToggle = !showFixedSidebar

    return NavigationStack {
      HStack(spacing: 0) {
        if showFixedSidebar {
          threadSidebar
            .frame(width: plan.listWidth)
            .frame(maxHeight: .infinity)
            .background(palette.sidebar)
            .overlay(alignment: .trailing) {
              Rectangle().fill(palette.hairline).frame(width: 1).ignoresSafeArea(edges: .vertical)
            }
          if plan.listGap > 0 {
            palette.canvas
              .frame(width: plan.listGap)
              .ignoresSafeArea(edges: .vertical)
          }
        }
        chatStage(plan, compact: false, showsListToggle: showDrawerToggle)
          .frame(minWidth: 280, maxWidth: .infinity, maxHeight: .infinity)
        if toolOpen {
          Rectangle().fill(palette.hairline).frame(width: 1).ignoresSafeArea(edges: .vertical)
          splitDetail
            .frame(width: min(340, max(280, plan.listWidth)))
            .frame(maxHeight: .infinity)
            .background(palette.canvas)
        }
      }
      .background(palette.canvas)
      .overlay(alignment: .leading) {
        if showDrawerToggle {
          floatingListOverlay(width: min(max(plan.listWidth, 280), 320), isOpen: listOpen)
        }
      }
    }
    .sheet(isPresented: $agentsSheet) {
      agentsSheetBody
    }
    .sheet(isPresented: $inspectorSheet, onDismiss: handleInspectorSheetDismiss) {
      inspectorSheetBody
    }
    .onChange(of: client.filePreview) { _, preview in
      if preview != nil {
        openTool(.files)
      }
    }
  }

  private func floatingListOverlay(width: CGFloat, isOpen: Bool) -> some View {
    ZStack(alignment: .leading) {
      if isOpen {
        Color.black.opacity(0.18)
          .ignoresSafeArea()
          .contentShape(Rectangle())
          .onTapGesture {
            withAnimation(.easeOut(duration: 0.2)) { listOpen = false }
          }
          .accessibilityLabel("Close chats")
          .accessibilityAddTraits(.isButton)
          .transition(.opacity)
        threadSidebar
          .frame(width: width)
          .frame(maxHeight: .infinity)
          .background(palette.sidebar)
          .overlay(alignment: .trailing) {
            Rectangle().fill(palette.hairline).frame(width: 1)
          }
          .shadow(color: .black.opacity(0.14), radius: 18, x: 4, y: 0)
          .transition(.move(edge: .leading))
      }
    }
    .animation(.easeOut(duration: 0.2), value: isOpen)
  }

  private var agentsSheetBody: some View {
    NavigationStack {
      InspectorView(client: client, pane: .agents, showsHeader: false)
        .navigationTitle("Subagents")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button("Close") { agentsSheet = false }
          }
        }
    }
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
  }

  private var inspectorSheetBody: some View {
    Group {
      if inspector == .sideChat {
        SideChatPane(client: client, compact: true, onCloseTab: closeInspectorSheet)
          .padding(.top, 10)
          .background(palette.canvas)
      } else {
        NavigationStack {
          Group {
            if let pane = inspector {
              InspectorView(client: client, pane: pane, showsHeader: false)
            } else {
              RightPanelChooser(client: client, showsTitle: false, showsShortcuts: false) { pane in
                if pane == .sideChat {
                  openSideChat()
                } else {
                  chooserForced = false
                  inspector = pane
                }
              }
            }
          }
          .navigationTitle(sheetTitle(for: inspector))
          .navigationBarTitleDisplayMode(.inline)
          .toolbar {
            ToolbarItem(placement: .cancellationAction) {
              Button("Close") { closeInspectorSheet() }
            }
          }
        }
      }
    }
    .presentationDetents(inspectorSheetDetents)
    .presentationDragIndicator(.visible)
  }

  private var inspectorSheetDetents: Set<PresentationDetent> {
    switch inspector {
    case nil, .agents, .subagents:
      return [.medium, .large]
    default:
      return [.large]
    }
  }

  private func sheetTitle(for pane: InspectorPane?) -> String {
    guard let pane else { return "Panels" }
    switch pane {
    case .files:
      return client.filePreview?.path.split(separator: "/").last.map(String.init) ?? "Files"
    case .file:
      return client.filePreview?.path.split(separator: "/").last.map(String.init) ?? "File"
    case .git, .diff: return "Diff"
    case .agents, .subagents: return "Subagents"
    case .terminal: return "Terminal"
    case .browser: return "Browser"
    case .pullRequest: return "Pull request"
    case .linked: return "Linked items"
    case .device: return "Device"
    case .sideChat: return "Side chat"
    }
  }

  private func closeInspectorSheet() {
    let closing = inspector
    inspectorSheet = false
    inspector = nil
    chooserForced = false
    if closing == .sideChat {
      sideChatOpen = false
    } else if closing == .files || closing == .file {
      client.clearFilePreview()
    }
  }

  private func handleInspectorSheetDismiss() {
    guard !layout.inspectorBesideChat else { return }
    let dismissed = inspector
    inspector = nil
    chooserForced = false
    if dismissed == .sideChat && !layout.sideChatBesideMain {
      sideChatOpen = false
    } else if dismissed == .files || dismissed == .file {
      client.clearFilePreview()
    }
  }

  private var threadSidebar: some View {
    ThreadListView(
      client: client,
      onSelect: { id in
        listOpen = false
        Task { await client.openThread(id) }
      },
      onNewThread: startNewThread,
      onOpenPalette: openPalette,
      onOpenSettings: openSettings,
      onOpenPullRequests: { openUtility(.pullRequests) },
      onOpenIssues: { openUtility(.issues) },
      onOpenUsage: { openUtility(.usage) },
      onOpenConnect: { openUtility(.connect) }
    )
  }

  private var paletteSheetBody: some View {
    NavigationStack {
      ZStack {
        palette.canvas.ignoresSafeArea()
        CommandPaletteView(
          client: client,
          actions: paletteActions,
          embeddedInSheet: true,
          onOpenThread: { id in
            pendingAfterPalette = { openThreadFromPalette(id) }
          },
          onDismiss: { paletteSheet = false }
        )
      }
      .navigationTitle("Search")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Close") { paletteSheet = false }
        }
      }
    }
    .presentationDetents([.large])
    .presentationDragIndicator(.visible)
  }

  private func utilitySheetBody(for sheet: iOSUtilitySheet) -> some View {
    NavigationStack {
      Group {
        switch sheet {
        case .settings:
          SettingsView(
            client: client,
            preference: Binding(
              get: { ConsoleColorSchemePreference(rawValue: schemeRaw) ?? .system },
              set: { schemeRaw = $0.rawValue }
            ),
            onClose: { utilitySheet = nil },
            showsCloseButton: false
          )
        case .pullRequests:
          PullRequestsList(client: client)
        case .issues:
          IssuesListView(client: client, showsHeader: false)
        case .usage:
          UsageConsentView(
            onAllow: { utilitySheet = nil },
            onDeny: { utilitySheet = nil },
            showsHeader: false
          )
        case .connect:
          MicrocodeConnectAccountSheet(client: client, onDismiss: { utilitySheet = nil })
        }
      }
      .navigationTitle(sheet.title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Close") { utilitySheet = nil }
        }
      }
    }
    .presentationDetents(sheet == .settings || sheet == .connect ? [.large] : [.medium, .large])
    .presentationDragIndicator(.visible)
  }

  private var paletteActions: [CommandPaletteAction] {
    [
      CommandPaletteAction(id: "new", title: "New thread", shortcut: "", icon: "square.and.pencil") {
        pendingAfterPalette = { startNewThread() }
      },
      CommandPaletteAction(id: "files", title: "Open files", shortcut: "", icon: "folder") {
        pendingAfterPalette = {
          if layout.shell == .compact {
            tab = .chats
            if path.last != .files { path.append(.files) }
          } else {
            openTool(.files)
          }
        }
      },
      CommandPaletteAction(id: "diff", title: "Open diff", shortcut: "", icon: "plusminus") {
        pendingAfterPalette = {
          if layout.shell == .compact {
            tab = .chats
            if path.last != .git { path.append(.git) }
          } else {
            openTool(.diff)
          }
        }
      },
      CommandPaletteAction(id: "side-chat", title: "Open side chat", shortcut: "", icon: "bubble.left.and.bubble.right") {
        pendingAfterPalette = {
          if layout.shell == .compact { tab = .chats }
          openSideChat()
        }
      },
      CommandPaletteAction(id: "connect", title: ProductIdentity.connectProductName, shortcut: "", icon: "cloud") {
        pendingAfterPalette = { openUtility(.connect) }
      },
      CommandPaletteAction(id: "settings", title: "Settings", shortcut: "", icon: "gearshape") {
        pendingAfterPalette = { openSettings() }
      },
      CommandPaletteAction(id: "prs", title: "Pull requests", shortcut: "", icon: "arrow.triangle.branch") {
        pendingAfterPalette = { openUtility(.pullRequests) }
      },
      CommandPaletteAction(id: "issues", title: "Issues", shortcut: "", icon: "circle.circle") {
        pendingAfterPalette = { openUtility(.issues) }
      },
      CommandPaletteAction(id: "usage", title: "Usage", shortcut: "", icon: "chart.bar") {
        pendingAfterPalette = { openUtility(.usage) }
      },
    ]
  }

  private func runPendingAfterPalette() {
    let next = pendingAfterPalette
    pendingAfterPalette = nil
    next?()
  }

  private func openPalette() {
    listOpen = false
    paletteSheet = true
  }

  private func openUtility(_ sheet: iOSUtilitySheet) {
    listOpen = false
    utilitySheet = sheet
  }

  private func openSettings() {
    listOpen = false
    if layout.shell == .compact {
      tab = .settings
    } else {
      utilitySheet = .settings
    }
  }

  private func startNewThread() {
    listOpen = false
    Task {
      await client.startNewThread()
      if layout.shell == .compact {
        tab = .chats
        if path.last != .thread("new") {
          path.append(.thread("new"))
        }
      }
    }
  }

  private func openThreadFromPalette(_ id: String) {
    if layout.shell == .compact {
      tab = .chats
      if path.last != .thread(id) {
        path.append(.thread(id))
      }
    }
    Task { await client.openThread(id) }
  }

  private func chatStage(
    _ plan: WorkspaceLayoutPlan,
    compact: Bool,
    showsTools: Bool = true,
    showsListToggle: Bool = false
  ) -> some View {
    GeometryReader { stageProxy in
      let showSide = sideChatOpen && plan.sideChatBesideMain
      let minSide: CGFloat = 240
      let maxSide = max(minSide, stageProxy.size.width - 280)
      let resolvedSideWidth = min(max(CGFloat(sideChatWidthStorage), minSide), maxSide)
      HStack(spacing: 0) {
        ChatWorkspaceView(client: client, compact: compact || showSide)
          .frame(minWidth: showSide ? 260 : 0, maxWidth: .infinity, maxHeight: .infinity)
        if showSide {
          SideChatResizeHandle(
            width: Binding(
              get: { resolvedSideWidth },
              set: { sideChatWidthStorage = Double($0) }
            ),
            minWidth: minSide,
            maxWidth: maxSide,
            defaultWidth: min(360, maxSide)
          )
          SideChatPane(client: client, compact: true, onCloseTab: { closeSideChat() })
            .frame(width: resolvedSideWidth)
            .frame(maxHeight: .infinity)
        }
      }
    }
    .toolbar {
      if showsTools {
        if showsListToggle {
          ToolbarItem(placement: .topBarLeading) {
            Button {
              withAnimation(.easeOut(duration: 0.2)) { listOpen.toggle() }
            } label: {
              Label("Chats", systemImage: "sidebar.left")
            }
          }
        }
        splitTools
      }
    }
    .navigationBarTitleDisplayMode(.inline)
    .environment(\.duoTrailingClearance, sideBarClearance)
  }

  @ViewBuilder
  private var splitDetail: some View {
    if let pane = inspector {
      InspectorView(
        client: client,
        pane: pane,
        showsHeader: pane != .sideChat,
        onCloseTab: {
          closeRightPanel()
        }
      )
    } else {
      RightPanelChooser(client: client, showsShortcuts: false, onClose: { closeRightPanel() }) { pane in
        if pane == .sideChat {
          openSideChat()
        } else {
          chooserForced = false
          inspector = pane
        }
      }
    }
  }

  private func closeRightPanel() {
    let closing = inspector
    inspector = nil
    chooserForced = false
    inspectorSheet = false
    if closing == .sideChat {
      sideChatOpen = false
    } else if closing == .files || closing == .file {
      client.clearFilePreview()
    }
  }

  @ToolbarContentBuilder
  private var splitTools: some ToolbarContent {
    toolButton("Files", "folder") { openTool(.files) }
    toolButton("Git", "arrow.triangle.branch") { openTool(.git) }
    toolButton("Agents", "person.2") { openAgents() }
    toolButton("Side chat", "bubble.left.and.bubble.right") { openSideChat() }
    toolButton("Panels", "square.grid.2x2") {
      if chooserForced && inspector == nil {
        closeRightPanel()
      } else {
        inspector = nil
        chooserForced = true
        if !layout.inspectorBesideChat { inspectorSheet = true }
      }
    }
  }

  @ToolbarContentBuilder
  private var floatingTools: some ToolbarContent {
    ToolbarItem(placement: .topBarLeading) {
      Button {
        withAnimation(.easeOut(duration: 0.2)) { listOpen.toggle() }
      } label: {
        Label("Chats", systemImage: "sidebar.left")
      }
    }
    splitTools
  }

  @ToolbarContentBuilder
  private var compactTools: some ToolbarContent {
    toolButton("Files", "folder") { path.append(.files) }
    toolButton("Git", "arrow.triangle.branch") { path.append(.git) }
    toolButton("Agents", "person.2") { path.append(.agents) }
    toolButton("Side chat", "bubble.left.and.bubble.right") { openSideChat() }
    toolButton("Terminal", "terminal") {
      terminalOpen.toggle()
    }
  }

  private func toolButton(
    _ title: String,
    _ icon: String,
    action: @escaping () -> Void
  ) -> some ToolbarContent {
    // Icon plus title lets the system place the item on a Duo side bar.
    ToolbarItem(placement: .primaryAction) {
      Button(action: action) {
        Label(title, systemImage: icon)
      }
    }
  }

  private func trailingClearance(_ proxy: GeometryProxy) -> CGFloat {
    proxy.safeAreaInsets.trailing
  }

  private func currentPlan(_ proxy: GeometryProxy) -> WorkspaceLayoutPlan {
    let fold = foldState(proxy)
    return WorkspaceLayout.plan(
      WorkspaceLayoutInput(
        width: proxy.size.width + proxy.safeAreaInsets.leading + proxy.safeAreaInsets.trailing,
        height: proxy.size.height,
        horizontalRegular: sizeClass == .regular,
        foldable: sawFoldable || fold.foldable,
        safeLeading: proxy.safeAreaInsets.leading,
        safeTrailing: trailingClearance(proxy),
        division: fold.division
      )
    )
  }

  private func rememberFold(_ proxy: GeometryProxy) {
    let fold = foldState(proxy)
    if fold.foldable { sawFoldable = true }
  }

  private func foldState(_ proxy: GeometryProxy) -> (foldable: Bool, division: WorkspaceDivision?) {
    guard #available(iOS 27.1, *) else { return (false, nil) }
    let known = proxy.reservedRegions(kind: .division, options: .includeInactive)
    let active = proxy.reservedRegions(kind: .division).first(where: \.isActive)
    let division = active.map {
      WorkspaceDivision(
        x: $0.frame.minX + proxy.safeAreaInsets.leading,
        y: $0.frame.minY,
        width: $0.frame.width,
        height: $0.frame.height
      )
    }
    return (!known.isEmpty || division != nil, division)
  }

  private func adopt(_ plan: WorkspaceLayoutPlan) {
    let usesDrawer =
      plan.shell == .floatingSidebar
      || (plan.shell == .columns && plan.collapseListForSideChat && sideChatOpen && plan.listGap == 0)
    if !usesDrawer {
      listOpen = false
    }
    if plan.shell == .compact {
      syncCompactPath()
    } else if sideChatOpen {
      path.removeAll { $0 == .sideChat }
    }
    if plan.sideChatBesideMain && inspector == .sideChat {
      inspector = nil
      inspectorSheet = false
    } else if plan.shell != .compact && sideChatOpen && !plan.sideChatBesideMain && inspector == nil {
      inspector = .sideChat
      inspectorSheet = true
    } else if plan.inspectorBesideChat {
      inspectorSheet = false
    } else if inspector != nil {
      inspectorSheet = true
    }
  }

  private func syncCompactPath() {
    guard layout.shell == .compact || sizeClass != .regular else { return }
    if let threadId = client.selectedThreadId, path.isEmpty {
      path.append(.thread(threadId))
    }
    if sideChatOpen, path.last != .sideChat, !path.contains(.sideChat) {
      if path.isEmpty, let threadId = client.selectedThreadId {
        path.append(.thread(threadId))
      }
      path.append(.sideChat)
    }
  }

  private func openTool(_ pane: InspectorPane) {
    chooserForced = false
    inspector = pane
    if layout.inspectorBesideChat {
      inspectorSheet = false
    } else {
      inspectorSheet = true
    }
  }

  private func openAgents() {
    if InspectorNavigation.agentsOpenPlan(sideChatOpen: sideChatOpen) == "overlay" || !layout.inspectorBesideChat {
      agentsSheet = true
    } else {
      inspector = .agents
      inspectorSheet = false
    }
  }

  private func openSideChat() {
    sideChatOpen = true
    chooserForced = false
    Task { await client.openSideChat() }
    if layout.shell == .compact {
      if path.last != .sideChat {
        path.append(.sideChat)
      }
    } else if !layout.sideChatBesideMain {
      inspector = .sideChat
      inspectorSheet = true
    } else {
      if inspector == .sideChat { inspector = nil }
      inspectorSheet = false
    }
  }

  private func closeSideChat() {
    sideChatOpen = false
    chooserForced = false
  }
}

enum iOSTab: Hashable { case chats, settings }

enum iOSUtilitySheet: String, Identifiable {
  case settings
  case connect
  case pullRequests
  case issues
  case usage

  var id: String { rawValue }

  var title: String {
    switch self {
    case .settings: return "Settings"
    case .connect: return ProductIdentity.connectProductName
    case .pullRequests: return "Pull requests"
    case .issues: return "Issues"
    case .usage: return "Usage"
    }
  }
}

enum iOSRoute: Hashable {
  case thread(String)
  case files
  case git
  case agents
  case file
  case sideChat
}
