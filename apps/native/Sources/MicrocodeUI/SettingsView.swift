import MicrocodeCore
import SwiftUI

public enum SettingsSection: String, CaseIterable, Identifiable {
  case general = "General"
  case appearance = "Appearance"
  case chat = "Chat"
  case diffs = "Diffs & pull requests"
  case keybindings = "Keybindings"
  case voice = "Voice"
  case snapshots = "SnapShots"
  case providers = "Providers"
  case threads = "Threads"
  case browser = "Browser"
  case devices = "Devices"
  case projects = "Projects"
  case source = "Source control & issues"
  case worktrees = "Worktrees"
  case environments = "Environments"
  case sharing = "Sharing & access"
  case maintenance = "Maintenance"
  case labs = "Labs"
  case about = "About"
  public var id: String { rawValue }

  var group: String {
    switch self {
    case .general, .appearance, .chat, .diffs, .keybindings, .voice, .snapshots: return ""
    case .providers, .threads, .browser, .devices: return "Agents"
    case .projects, .source, .worktrees: return "Code"
    case .environments, .sharing: return "Connections"
    case .maintenance, .labs, .about: return "App"
    }
  }

  var icon: String {
    switch self {
    case .general: return "slider.horizontal.3"
    case .appearance: return "circle.lefthalf.filled"
    case .chat: return "text.bubble"
    case .diffs: return "doc"
    case .keybindings: return "keyboard"
    case .voice: return "mic"
    case .snapshots: return "camera.viewfinder"
    case .providers: return "shippingbox"
    case .threads: return "bubble.left.and.bubble.right"
    case .browser: return "globe"
    case .devices: return "iphone"
    case .projects: return "folder"
    case .source: return "arrow.triangle.branch"
    case .worktrees: return "rectangle.split.3x1"
    case .environments: return "server.rack"
    case .sharing: return "lock"
    case .maintenance: return "wrench"
    case .labs: return "flask"
    case .about: return "info.circle"
    }
  }
}

public struct SettingsView: View {
  var client: MicrocodeClient?
  @Binding var preference: ConsoleColorSchemePreference
  var onClose: () -> Void
  var showsCloseButton: Bool
  @State private var section: SettingsSection = .general
  @State private var showingDetail = false
  @State private var query = ""
  @State private var showConnectSignIn = false
  @State private var showAccountSheet = false
  @AppStorage("microcode.labsAcknowledged") private var labsAcknowledged = false
  @AppStorage("microcode.inAppNotifications") private var inAppNotifications = false
  @AppStorage("microcode.diffIgnoreWhitespace") private var diffIgnoreWhitespace = true
  @AppStorage("microcode.sidebarGroupByProject") private var sidebarGroupByProject = false
  @FocusState private var searchFocused: Bool
  @Environment(\.consolePalette) private var palette

  public init(
    client: MicrocodeClient?,
    preference: Binding<ConsoleColorSchemePreference>,
    onClose: @escaping () -> Void,
    showsCloseButton: Bool = true
  ) {
    self.client = client
    self._preference = preference
    self.onClose = onClose
    self.showsCloseButton = showsCloseButton
  }

  public var body: some View {
    GeometryReader { proxy in
      let compact = proxy.size.width < 560
      if compact {
        if showingDetail {
          detailPane(compact: true)
        } else {
          nav(compact: true)
        }
      } else {
        HStack(spacing: 0) {
          nav(compact: false)
          Rectangle().fill(palette.hairline).frame(width: 1)
          detailPane(compact: false)
        }
      }
    }
    .duoClearSideBar()
    .background(palette.canvas)
    .sheet(isPresented: $showConnectSignIn) {
      if let client {
        ConnectSignInSheet(
          client: client,
          onSignedIn: {
            showConnectSignIn = false
            if !client.cloudLoading && client.cloudEnvironments.isEmpty {
              Task { await client.refreshCloudEnvironments() }
            }
          },
          onDismiss: {
            showConnectSignIn = false
          }
        )
      }
    }
    .sheet(isPresented: $showAccountSheet) {
      if let client {
        MicrocodeConnectAccountSheet(
          client: client,
          onDismiss: {
            showAccountSheet = false
          }
        )
      }
    }
  }

  private func detailPane(compact: Bool) -> some View {
    VStack(spacing: 0) {
      HStack(spacing: 8) {
        if compact {
          Button {
            showingDetail = false
          } label: {
            HStack(spacing: 4) {
              Image(systemName: "chevron.left")
                .font(.system(size: 12, weight: .semibold))
              Text("Settings")
            }
            .foregroundStyle(palette.textMuted)
            .padding(.vertical, 8)
            .padding(.trailing, 4)
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Back to Settings")
        } else {
          Text("Settings")
            .foregroundStyle(palette.textMuted)
        }
        Text("/")
          .foregroundStyle(palette.textMuted)
        Text(section.rawValue)
          .font(ConsoleFont.sans(13, weight: .medium))
          .lineLimit(1)
        Spacer()
        if !compact && showsCloseButton {
          Button(action: onClose) {
            Image(systemName: "xmark")
              .font(.system(size: 12, weight: .medium))
              .foregroundStyle(palette.textMuted)
              .frame(width: 28, height: 28)
              .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Close settings")
        }
      }
      .padding(.horizontal, compact ? 14 : 18)
      .frame(minHeight: 44)
      Rectangle().fill(palette.hairline).frame(height: 1)
      ZStack {
        ScrollView {
          content
            .padding(compact ? 16 : 28)
            .frame(maxWidth: 760, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .topLeading)
        }
        if section == .labs && !labsAcknowledged {
          labsWarning
        }
      }
    }
  }

  private func nav(compact: Bool) -> some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 2) {
        HStack(spacing: 6) {
          Image(systemName: "magnifyingglass")
            .font(.system(size: 12))
            .foregroundStyle(palette.textMuted)
          TextField("Search", text: $query)
            .textFieldStyle(.plain)
            .font(ConsoleFont.sans(13))
            .focused($searchFocused)
          if !query.isEmpty {
            Button {
              query = ""
            } label: {
              Image(systemName: "xmark.circle.fill")
                .font(.system(size: 12))
                .foregroundStyle(palette.textMuted)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Clear search")
          }
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 7)
        .background(palette.surface)
        .overlay(
          RoundedRectangle(cornerRadius: 8, style: .continuous)
            .stroke(searchFocused ? palette.ember : palette.hairlineStrong, lineWidth: searchFocused ? 1.5 : 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        .padding(.bottom, 8)
        if filteredSections.isEmpty {
          Text("No matching settings")
            .font(ConsoleFont.sans(12))
            .foregroundStyle(palette.textMuted)
            .frame(maxWidth: .infinity, alignment: .center)
            .padding(.vertical, 24)
        }
        ForEach(filteredSections) { item in
          if item.group != previousGroup(item) {
            Text(item.group.uppercased())
              .font(ConsoleFont.sans(10.5, weight: .semibold))
              .tracking(0.6)
              .foregroundStyle(palette.textMuted)
              .padding(.top, 14)
              .padding(.bottom, 2)
              .padding(.horizontal, 8)
          }
          let selected = !compact && section == item
          Button {
            section = item
            if compact { showingDetail = true }
          } label: {
            HStack(spacing: 8) {
              Image(systemName: item.icon)
                .font(.system(size: 13))
                .foregroundStyle(selected ? palette.text : palette.textMuted)
                .frame(width: 18)
              Text(item.rawValue)
                .font(ConsoleFont.sans(13, weight: selected ? .medium : .regular))
                .foregroundStyle(palette.text)
                .lineLimit(1)
              Spacer()
              if compact {
                Image(systemName: "chevron.right")
                  .font(.system(size: 11, weight: .semibold))
                  .foregroundStyle(palette.textMuted)
              }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, compact ? 10 : 6)
            .background(selected ? palette.sidebarRowSelected : Color.clear)
            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
        }
      }
      .padding(12)
    }
    .frame(width: compact ? nil : 228)
    .frame(maxWidth: compact ? .infinity : nil, maxHeight: .infinity, alignment: .topLeading)
    .background(palette.sidebar)
  }

  private var filteredSections: [SettingsSection] {
    let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if needle.isEmpty { return SettingsSection.allCases }
    return SettingsSection.allCases.filter {
      $0.rawValue.lowercased().contains(needle) || $0.group.lowercased().contains(needle)
    }
  }

  private func previousGroup(_ item: SettingsSection) -> String {
    guard let index = filteredSections.firstIndex(of: item), index > 0 else { return "" }
    return filteredSections[index - 1].group
  }

  @ViewBuilder
  private var content: some View {
    switch section {
    case .appearance:
      appearance
    case .chat:
      chat
    case .keybindings:
      keybindings
    case .providers:
      providers
    case .diffs:
      diffs
    case .voice:
      voice
    case .threads:
      threads
    case .projects:
      projects
    case .environments:
      environments
    case .about:
      about
    case .labs:
      labs
    case .maintenance:
      maintenance
    case .sharing:
      sharing
    case .snapshots:
      snapshots
    case .browser:
      browser
    case .devices:
      devices
    case .source:
      sourceControl
    case .worktrees:
      worktrees
    case .general:
      general
    }
  }

  private var general: some View {
    VStack(alignment: .leading, spacing: 18) {
      settingsCard("Notifications") {
        settingsRow("Thread notifications", "System alerts when a thread finishes, fails, or needs input.") {
          Text("Off").foregroundStyle(palette.textMuted)
        }
        settingsRow("In-app notifications", "Show a toast for thread notifications while this app has focus.") {
          settingsToggle($inAppNotifications)
        }
      }
      settingsCard("Sidebar") {
        settingsRow("Project grouping", "Combine matching repositories across environments.") {
          statusCaption("Web/Desktop only")
        }
      }
    }
  }

  private var appearance: some View {
    VStack(alignment: .leading, spacing: 18) {
      Text("Color scheme").font(ConsoleFont.sans(16, weight: .semibold))
      HStack(spacing: 12) {
        schemeCard("System", .system)
        schemeCard("Light", .light)
        schemeCard("Dark", .dark)
      }
      Text("Themes").font(ConsoleFont.sans(16, weight: .semibold))
      LazyVGrid(columns: [GridItem(.adaptive(minimum: 160), spacing: 12)], spacing: 12) {
        themeSwatch("Microcode", Color(hex: 0xB54D24), Color(hex: 0xE07B4C))
        themeSwatch("Classic", Color(hex: 0xD9D3F0), Color(hex: 0x1C1B2A))
        themeSwatch("T3 Chat", Color(hex: 0xF07AB5), Color(hex: 0x6B2158))
        themeSwatch("Grove", Color(hex: 0x7DCEA0), Color(hex: 0x1E3A2F))
        themeSwatch("Ocean", Color(hex: 0x7FB3E0), Color(hex: 0x1B3A57))
        themeSwatch("Ember", Color(hex: 0xE8B298), Color(hex: 0x6A3A28))
      }
    }
  }

  private var chat: some View {
    VStack(alignment: .leading, spacing: 18) {
      settingsCard("Composer") {
        settingsRow("Rich text composer", "Show formatted Markdown as you type.") {
          statusCaption("Web/Desktop only")
        }
        settingsRow("Send shortcut", "Choose when Enter sends a prompt or inserts a new line.") {
          Text("Enter").foregroundStyle(palette.textMuted)
        }
      }
    }
  }

  private var keybindings: some View {
    settingsCard("Keybindings") {
      keyRow("Command palette", "⌘ K")
      keyRow("Toggle sidebar", "⌘ B")
      keyRow("Toggle terminal", "⌘ J")
      keyRow("Toggle right panel", "⌘ ⌥ B")
      keyRow("Files", "⌘ ⇧ F")
      keyRow("Diff", "⌘ ⇧ D")
      keyRow("New thread", "⌘ ⇧ N")
      keyRow("Stop run", "⌘ .")
      keyRow("Settings", "⌘ ,")
    }
  }

  private var providers: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("Providers").font(ConsoleFont.sans(16, weight: .semibold))
      let list = client?.providers ?? []
      if list.isEmpty {
        Text("No providers configured yet.")
          .font(ConsoleFont.sans(13))
          .foregroundStyle(palette.textMuted)
          .padding(14)
          .frame(maxWidth: .infinity, alignment: .leading)
          .background(palette.surface)
          .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(palette.hairline, lineWidth: 1))
          .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
      }
      ForEach(list) { provider in
        HStack(spacing: 12) {
          VStack(alignment: .leading, spacing: 2) {
            Text(provider.name).font(ConsoleFont.sans(14, weight: .medium))
            Text(provider.detail).font(ConsoleFont.sans(12)).foregroundStyle(palette.textMuted)
          }
          Spacer()
          providerStatus(ready: provider.ready)
        }
        .padding(12)
        .background(palette.surface)
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(palette.hairline, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
      }
    }
  }

  private var diffs: some View {
    VStack(alignment: .leading, spacing: 18) {
      settingsCard("Diffs") {
        settingsRow("Diff layout", "Show diffs stacked or side by side.") { Text("Stacked").foregroundStyle(palette.textMuted) }
        settingsRow("Hide whitespace changes", "Ignore whitespace-only edits by default.") {
          settingsToggle(hideWhitespaceBinding)
        }
        settingsRow("Default diff file state", "Start with files expanded or collapsed.") { Text("Collapsed").foregroundStyle(palette.textMuted) }
        settingsRow("Diff colors", "Colors for additions and deletions.") { Text("Red & green").foregroundStyle(palette.textMuted) }
      }
      settingsCard("Pull requests") {
        settingsRow("Open pull requests in Microcode", "Clicking a pull request link opens it here.") {
          statusCaption("Web/Desktop only")
        }
      }
    }
  }

  private var voice: some View {
    settingsCard("Transcription") {
      settingsRow("Model", "Parakeet Unified English. Audio stays on this computer.") { Text("Download").foregroundStyle(palette.textMuted) }
      settingsRow("Language", "Parakeet uses a fixed language.") { Text("Auto (English)").foregroundStyle(palette.textMuted) }
      settingsRow("Clean up transcripts", "Off by default.") { statusCaption("Web/Desktop only") }
      settingsRow("Raw audio", "Attach a recording instead of transcribing when the model supports audio.") {
        statusCaption("Web/Desktop only")
      }
    }
  }

  private var threads: some View {
    VStack(alignment: .leading, spacing: 18) {
      settingsCard("New projects") {
        settingsRow("Add project starts in", "Leave empty to use ~/.") { Text("~/").foregroundStyle(palette.textMuted) }
      }
      settingsCard("New threads") {
        settingsRow("Permissions", "Default permissions for new threads.") { Text("Full access").foregroundStyle(palette.textMuted) }
        settingsRow("Workspace", "Where new threads start.") { Text("Current checkout").foregroundStyle(palette.textMuted) }
      }
    }
  }

  private var projects: some View {
    VStack(alignment: .leading, spacing: 16) {
      Text("Choose a project")
        .font(ConsoleFont.sans(16, weight: .semibold))
        .frame(maxWidth: .infinity)
      Text("Choose a project to manage its name, icon, checkouts and actions.")
        .font(ConsoleFont.sans(13))
        .foregroundStyle(palette.textMuted)
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
      Text("Your projects").font(ConsoleFont.sans(14, weight: .medium))
      let projectList = client?.shell.projects ?? []
      if projectList.isEmpty {
        Text("No projects yet.")
          .font(ConsoleFont.sans(13))
          .foregroundStyle(palette.textMuted)
          .padding(14)
          .frame(maxWidth: .infinity, alignment: .leading)
          .background(palette.surface)
          .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(palette.hairline, lineWidth: 1))
          .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
      }
      ForEach(projectList) { project in
        HStack(spacing: 10) {
          Text(String(project.title.prefix(2)).uppercased())
            .font(ConsoleFont.mono(11, weight: .semibold))
            .foregroundStyle(palette.ember)
          Text(project.title)
            .font(ConsoleFont.sans(13, weight: .medium))
          Text(project.workspaceRoot)
            .font(ConsoleFont.sans(12))
            .foregroundStyle(palette.textMuted)
            .lineLimit(1)
          Spacer()
          Image(systemName: "chevron.right")
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(palette.textMuted)
        }
        .padding(12)
        .background(palette.surface)
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(palette.hairline, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
      }
    }
  }

  private var environments: some View {
    VStack(alignment: .leading, spacing: 18) {
      if let client {
        connectAccountCard(client)
        if !client.hostRequests.isEmpty {
          HostRequestsSection(client: client)
        }
        if client.clerkAuth.isSignedIn {
          VStack(alignment: .leading, spacing: 10) {
            Text(ProductIdentity.connectProductName)
              .font(ConsoleFont.sans(14, weight: .semibold))
            CloudEnvironmentRows(client: client, showsUnlink: true) { env in
              Task { await client.connectRelay(env) }
            }
          }
        }
        if let directHost = directConnectionHost(for: client) {
          VStack(alignment: .leading, spacing: 10) {
            Text("Current connection")
              .font(ConsoleFont.sans(14, weight: .semibold))
            HStack(spacing: 12) {
              VStack(alignment: .leading, spacing: 2) {
                let label = client.descriptor?.label
                if let label, !label.isEmpty, label != directHost {
                  Text(label)
                    .font(ConsoleFont.sans(13, weight: .medium))
                    .lineLimit(1)
                  Text(directHost)
                    .font(ConsoleFont.mono(11))
                    .foregroundStyle(palette.textMuted)
                    .lineLimit(1)
                    .truncationMode(.middle)
                } else {
                  Text(directHost)
                    .font(ConsoleFont.sans(13, weight: .medium))
                    .lineLimit(1)
                    .truncationMode(.middle)
                }
              }
              Spacer(minLength: 8)
              Text("Direct")
                .font(ConsoleFont.sans(11, weight: .medium))
                .foregroundStyle(palette.textMuted)
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(palette.codeSlab)
                .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).stroke(palette.hairlineStrong, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
            }
            .padding(12)
            .background(palette.surface)
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(palette.hairline, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
          }
        }
      } else {
        Text("Environments").font(ConsoleFont.sans(16, weight: .semibold))
        Text("No active client session.")
          .font(ConsoleFont.sans(13))
          .foregroundStyle(palette.textMuted)
          .padding(14)
          .frame(maxWidth: .infinity, alignment: .leading)
          .background(palette.surface)
          .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(palette.hairline, lineWidth: 1))
          .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
      }
    }
    .task(id: client?.clerkAuth.isSignedIn) {
      guard let client else { return }
      if client.clerkAuth.isSignedIn && client.cloudEnvironments.isEmpty {
        await client.refreshCloudEnvironments()
      }
    }
  }

  private func connectAccountCard(_ client: MicrocodeClient) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("Environments").font(ConsoleFont.sans(16, weight: .semibold))
      if client.clerkAuth.isSignedIn {
        let account = client.clerkAuth.account
        let fullName = account?.fullName?.trimmingCharacters(in: .whitespacesAndNewlines)
        let email = account?.email?.trimmingCharacters(in: .whitespacesAndNewlines)
        let title = (fullName?.isEmpty == false ? fullName : nil)
          ?? (email?.isEmpty == false ? email : nil)
          ?? "Signed in"
        let subtitle: String = {
          if fullName?.isEmpty == false, let email, !email.isEmpty {
            return email
          }
          return ProductIdentity.connectProductName
        }()
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 12) {
            connectAccountIdentity(title: title, subtitle: subtitle)
            Spacer(minLength: 8)
            connectAccountActions(client)
          }
          VStack(alignment: .leading, spacing: 12) {
            connectAccountIdentity(title: title, subtitle: subtitle)
            connectAccountActions(client)
          }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.surface)
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(palette.hairline, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
      } else {
        VStack(alignment: .leading, spacing: 12) {
          HStack(alignment: .top, spacing: 12) {
            Image(systemName: "cloud")
              .font(.system(size: 16, weight: .medium))
              .foregroundStyle(palette.ember)
              .frame(width: 32, height: 32)
              .background(palette.ember.opacity(0.10))
              .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            VStack(alignment: .leading, spacing: 3) {
              Text(ProductIdentity.connectProductName)
                .font(ConsoleFont.sans(14, weight: .semibold))
              Text("Connect to your linked machines from anywhere.")
                .font(ConsoleFont.sans(12))
                .foregroundStyle(palette.textMuted)
                .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
          }
          Button("Sign in to Microcode Connect") {
            showConnectSignIn = true
          }
          .buttonStyle(EmberButtonStyle())
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.surface)
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(palette.hairline, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
      }
    }
  }

  private func connectAccountIdentity(title: String, subtitle: String) -> some View {
    HStack(spacing: 10) {
      Circle()
        .fill(palette.success)
        .frame(width: 8, height: 8)
      VStack(alignment: .leading, spacing: 2) {
        Text(title)
          .font(ConsoleFont.sans(13, weight: .semibold))
          .lineLimit(1)
          .truncationMode(.middle)
        Text(subtitle)
          .font(ConsoleFont.sans(12))
          .foregroundStyle(palette.textMuted)
          .lineLimit(1)
          .truncationMode(.middle)
      }
    }
  }

  private func connectAccountActions(_ client: MicrocodeClient) -> some View {
    HStack(spacing: 8) {
      compactActionButton("Manage") {
        showAccountSheet = true
      }
      Button {
        Task { await client.refreshCloudEnvironments() }
      } label: {
        HStack(spacing: 5) {
          if client.cloudLoading {
            ProgressView()
              .controlSize(.mini)
          }
          Text("Refresh")
        }
        .font(ConsoleFont.sans(12, weight: .medium))
        .foregroundStyle(palette.text)
        .lineLimit(1)
        .fixedSize(horizontal: true, vertical: false)
        .padding(.horizontal, 10)
        .padding(.vertical, 5)
        .background(palette.canvas)
        .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).stroke(palette.hairlineStrong, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
      }
      .buttonStyle(.plain)
      .disabled(client.cloudLoading)
      compactActionButton("Sign out") {
        Task { await client.signOutConnect() }
      }
      .disabled(client.clerkAuth.busy)
    }
  }

  private func compactActionButton(_ title: String, action: @escaping () -> Void) -> some View {
    Button(title, action: action)
      .buttonStyle(.plain)
      .font(ConsoleFont.sans(12, weight: .medium))
      .foregroundStyle(palette.text)
      .lineLimit(1)
      .fixedSize(horizontal: true, vertical: false)
      .padding(.horizontal, 10)
      .padding(.vertical, 5)
      .background(palette.canvas)
      .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).stroke(palette.hairlineStrong, lineWidth: 1))
      .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
  }

  private func directConnectionHost(for client: MicrocodeClient) -> String? {
    guard client.activeConnectionMethod == "direct",
      client.phase == .live || client.phase == .connecting
    else { return nil }
    if let url = client.httpBaseURL {
      if let host = url.host, !host.isEmpty {
        if let port = url.port {
          return "\(host):\(port)"
        }
        return host
      }
      let raw = url.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
      if !raw.isEmpty { return raw }
    }
    if let label = client.descriptor?.label, !label.isEmpty {
      return label
    }
    return nil
  }

  private var sharing: some View {
    settingsCard(client?.descriptor?.label ?? "This machine") {
      settingsRow("Network access", "Only this machine can connect.") { statusCaption("Web/Desktop only") }
      settingsRow("Preview tunnel", "Lets other devices open this machine's local servers.") {
        statusCaption("Web/Desktop only")
      }
    }
  }

  private var maintenance: some View {
    VStack(alignment: .leading, spacing: 18) {
      settingsCard("Updates") {
        settingsRow("Provider update checks", "Check installed provider CLIs for newer versions.") {
          statusCaption("Web/Desktop only")
        }
        settingsRow("Continue threads after restarts", "Resume interrupted threads after an update or crash.") {
          statusCaption("Web/Desktop only")
        }
      }
    }
  }

  private var labs: some View {
    settingsCard("Beta") {
      settingsRow("Boring sidebar (group by project)", "Group sidebar threads into project folders.") {
        settingsToggle($sidebarGroupByProject)
      }
      settingsRow("Thread groups", "Add or move threads into groups.") { statusCaption("Web/Desktop only") }
      settingsRow("Guest links", "Share a thread with a guest.") { statusCaption("Web/Desktop only") }
    }
  }

  private var snapshots: some View {
    VStack(alignment: .leading, spacing: 14) {
      Text("SnapShots").font(ConsoleFont.sans(16, weight: .semibold))
      notice("Only available in the desktop app.")
      settingsCard("Capture") {
        settingsRow("SnapShots", "Capture a window and attach it to your current draft.") {
          statusCaption("Desktop only")
        }
      }
    }
  }

  private var browser: some View {
    VStack(alignment: .leading, spacing: 18) {
      scopePills
      settingsCard("Agent access") {
        settingsRow("Agent browser access", "Allow agents to use the shared browser. Projects can override it.") {
          statusCaption("Desktop only")
        }
      }
      VStack(alignment: .leading, spacing: 12) {
        Text("Browsing").font(ConsoleFont.sans(16, weight: .semibold))
        notice("Only available in the desktop app.")
        HStack {
          VStack(alignment: .leading, spacing: 4) {
            Text("Browser profiles").font(ConsoleFont.sans(13, weight: .medium))
            Text("Profiles separate cookies and logins. Incognito data is cleared when the app closes.")
              .font(ConsoleFont.sans(12))
              .foregroundStyle(palette.textMuted)
          }
          Spacer()
          Text("+ Add profile")
            .font(ConsoleFont.sans(12))
            .lineLimit(1)
            .fixedSize(horizontal: true, vertical: false)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(palette.surface)
            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(palette.hairlineStrong, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        HStack {
          Text("Default")
          Text("Default")
            .font(ConsoleFont.sans(11, weight: .medium))
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(palette.ember)
            .foregroundStyle(palette.accentForeground)
            .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
          Spacer()
        }
        .padding(10)
        .background(palette.surface)
        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(palette.hairline, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        settingsCard("Defaults") {
          settingsRow("Open links in", "Where links in the chat and terminal open. Hold ⌘ or Ctrl while clicking a link to open it in your default browser either way.") {
            Text("Your default browser").foregroundStyle(palette.textMuted)
          }
          settingsRow("Auto-show floating preview", "Show the floating preview when an agent opens a browser or device unless the agent says otherwise, and when you close the right panel.") {
            statusCaption("Web/Desktop only")
          }
          settingsRow("Search engine", "What the address bar searches when you type something that isn't a URL.") {
            Text("DuckDuckGo").foregroundStyle(palette.textMuted)
          }
        }
      }
    }
  }

  private var devices: some View {
    VStack(alignment: .leading, spacing: 18) {
      scopePills
      settingsCard("Devices") {
        settingsRow("Use devices", "Open simulators and emulators in the Device panel. Hub: Not installed.") {
          statusCaption("Web/Desktop only")
        }
        settingsRow("Agents can use devices", "New agent sessions can open and drive these devices. agent-device: Not installed") {
          statusCaption("Web/Desktop only")
        }
      }
      VStack(alignment: .leading, spacing: 12) {
        HStack {
          Text("Device sources").font(ConsoleFont.sans(16, weight: .semibold))
          Spacer()
          Text("+ Add source")
            .font(ConsoleFont.sans(12))
            .lineLimit(1)
            .fixedSize(horizontal: true, vertical: false)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(palette.surface)
            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(palette.hairlineStrong, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        settingsRow("Local simulators", "Simulators and emulators installed on this environment's machine.") {
          EmptyView()
        }
        .padding(12)
        .background(palette.surface)
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(palette.hairline, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
      }
    }
  }

  private var scopePills: some View {
    ViewThatFits(in: .horizontal) {
      HStack(spacing: 6) {
        Spacer(minLength: 0)
        scopeContent
        Spacer(minLength: 0)
      }
      VStack(alignment: .leading, spacing: 6) {
        HStack(spacing: 6) {
          Text("Applying settings for").foregroundStyle(palette.textMuted)
          scopeChip("All projects")
        }
        HStack(spacing: 6) {
          Text("across").foregroundStyle(palette.textMuted)
          scopeChip("All environments")
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .font(ConsoleFont.sans(12))
  }

  @ViewBuilder
  private var scopeContent: some View {
    Text("Applying settings for").foregroundStyle(palette.textMuted)
    scopeChip("All projects")
    Text("across").foregroundStyle(palette.textMuted)
    scopeChip("All environments")
  }

  private func scopeChip(_ title: String) -> some View {
    Text(title)
      .lineLimit(1)
      .fixedSize(horizontal: true, vertical: false)
      .padding(.horizontal, 8)
      .padding(.vertical, 4)
      .background(palette.surface)
      .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(palette.hairlineStrong, lineWidth: 1))
      .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
  }

  private func notice(_ text: String) -> some View {
    HStack(spacing: 6) {
      Image(systemName: "info.circle")
        .foregroundStyle(palette.ember)
      Text(text).foregroundStyle(palette.textMuted)
    }
    .font(ConsoleFont.sans(12))
  }

  private var sourceControl: some View {
    VStack(alignment: .leading, spacing: 18) {
      settingsCard("Repositories") {
        settingsRow("Automatically pull", "Keeps the default branch current when the checkout has no local changes.") {
          statusCaption("Web/Desktop only")
        }
        settingsRow("Default merge method", "Pull requests start with this method.") {
          Text("Last selected").foregroundStyle(palette.textMuted)
        }
      }
      settingsCard("Version Control") {
        settingsRow("Git", "Available.") { statusCaption("Enabled") }
        settingsRow("Jujutsu", "Coming soon.") { EmptyView() }
      }
    }
  }

  private var worktrees: some View {
    VStack(alignment: .leading, spacing: 18) {
      settingsCard("Creation") {
        settingsRow("Worktree location", "Folder where new worktrees are created.") {
          Text("Default").foregroundStyle(palette.textMuted)
        }
        settingsRow("Start from remote", "Uses the latest commit of the base branch's tracked remote branch.") {
          statusCaption("Web/Desktop only")
        }
      }
      settingsCard("Branches") {
        settingsRow("Worktree branch naming", "How new worktree branches are named.") {
          Text("Static prefix").foregroundStyle(palette.textMuted)
        }
        settingsRow("Branch prefix", "Leave empty for no prefix.") {
          Text("microcode").foregroundStyle(palette.textMuted)
        }
      }
    }
  }

  private var labsWarning: some View {
    ZStack {
      palette.canvas.opacity(0.86)
        .ignoresSafeArea()
      VStack(alignment: .leading, spacing: 12) {
        Image(systemName: "flask")
          .foregroundStyle(palette.ember)
        Text("Labs features are not stable")
          .font(ConsoleFont.sans(16, weight: .semibold))
        Text("Everything in Labs is still being built. Features here can change, break, or go away in any update, and some act on your threads and machines.")
          .font(ConsoleFont.sans(13))
          .foregroundStyle(palette.textMuted)
        Text("Turn on only what you want to try. You can turn any of them off here later.")
          .font(ConsoleFont.sans(13))
          .foregroundStyle(palette.textMuted)
        HStack(spacing: 8) {
          Spacer()
          Button("Go back") { section = .general }
            .buttonStyle(.plain)
            .font(ConsoleFont.sans(13, weight: .medium))
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .background(palette.surface)
            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(palette.hairlineStrong, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
          Button("I understand") {
            labsAcknowledged = true
          }
          .buttonStyle(EmberButtonStyle())
        }
      }
      .padding(20)
      .frame(maxWidth: 380, alignment: .leading)
      .background(palette.slab)
      .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(palette.hairlineStrong, lineWidth: 1))
      .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
      .shadow(color: .black.opacity(0.18), radius: 20, y: 8)
      .padding(.horizontal, 16)
    }
  }

  private var about: some View {
    VStack(alignment: .leading, spacing: 18) {
      settingsCard("App") {
        settingsRow("Version", "Current version of the application.") {
          Text(client?.descriptor?.serverVersion ?? "0.0.0-dev").foregroundStyle(palette.textMuted)
        }
        settingsRow("Welcome page", "See your agents, import projects, and set up your phone.") {
          Text("Open").foregroundStyle(palette.textMuted)
        }
      }
      settingsCard("Legal") {
        settingsRow("Privacy policy", "No usage data or telemetry is collected or sent.") { Text("View policy").foregroundStyle(palette.textMuted) }
        settingsRow("Open source licenses", "Notices for dependencies, assets, and optional tools.") { Text("View licenses").foregroundStyle(palette.textMuted) }
      }
    }
  }

  private func schemeCard(_ title: String, _ value: ConsoleColorSchemePreference) -> some View {
    let selected = preference == value
    return Button {
      preference = value
    } label: {
      VStack(spacing: 6) {
        Group {
          switch value {
          case .system:
            HStack(spacing: 0) {
              Color(hex: 0xF8F6F1)
              Color(hex: 0x131210)
            }
          case .light:
            Color(hex: 0xF8F6F1)
          case .dark:
            Color(hex: 0x131210)
          }
        }
        .frame(height: 72)
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay(
          RoundedRectangle(cornerRadius: 8, style: .continuous)
            .stroke(selected ? palette.ember : palette.hairlineStrong, lineWidth: selected ? 2 : 1)
        )
        Text(title)
          .font(ConsoleFont.sans(12, weight: selected ? .medium : .regular))
          .foregroundStyle(selected ? palette.text : palette.textMuted)
      }
    }
    .buttonStyle(.plain)
  }

  private func themeSwatch(_ name: String, _ a: Color, _ b: Color) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        Circle().fill(a).frame(width: 28, height: 28)
        Circle().fill(b).frame(width: 28, height: 28)
      }
      Text(name).font(ConsoleFont.sans(12, weight: .medium))
    }
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(palette.surface)
    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(palette.hairline, lineWidth: 1))
    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
  }

  private func settingsCard(_ title: String, @ViewBuilder content: () -> some View) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(title).font(ConsoleFont.sans(16, weight: .semibold))
      VStack(alignment: .leading, spacing: 14) { content() }
        .padding(14)
        .background(palette.surface)
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(palette.hairline, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
  }

  private func settingsRow(_ title: String, _ detail: String, @ViewBuilder trailing: () -> some View) -> some View {
    HStack(alignment: .center, spacing: 16) {
      VStack(alignment: .leading, spacing: 3) {
        Text(title).font(ConsoleFont.sans(13, weight: .medium))
        Text(detail).font(ConsoleFont.sans(12)).foregroundStyle(palette.textMuted)
      }
      Spacer(minLength: 8)
      trailing()
        .fixedSize(horizontal: true, vertical: false)
    }
  }

  private var hideWhitespaceBinding: Binding<Bool> {
    Binding(
      get: { client?.diffIgnoreWhitespace ?? diffIgnoreWhitespace },
      set: { newValue in
        diffIgnoreWhitespace = newValue
        guard let client else { return }
        Task { await client.setDiffIgnoreWhitespace(newValue) }
      }
    )
  }

  private func statusCaption(_ text: String) -> some View {
    Text(text)
      .font(ConsoleFont.sans(12))
      .foregroundStyle(palette.textMuted)
  }

  private func providerStatus(ready: Bool) -> some View {
    HStack(spacing: 6) {
      Circle()
        .fill(ready ? palette.success : palette.textMuted.opacity(0.5))
        .frame(width: 7, height: 7)
      Text(ready ? "Ready" : "Unavailable")
        .font(ConsoleFont.sans(12))
        .foregroundStyle(palette.textMuted)
    }
  }

  private func settingsToggle(_ isOn: Binding<Bool>) -> some View {
    Toggle("", isOn: isOn)
      .labelsHidden()
      .toggleStyle(.switch)
      .tint(palette.ember)
      #if os(macOS)
      .controlSize(.small)
      #endif
  }

  private func keyRow(_ title: String, _ shortcut: String) -> some View {
    HStack {
      Text(title).font(ConsoleFont.sans(13))
      Spacer()
      Text(shortcut)
        .font(ConsoleFont.mono(12))
        .foregroundStyle(palette.textMuted)
        .padding(.horizontal, 6)
        .padding(.vertical, 2)
        .background(palette.codeSlab)
        .overlay(RoundedRectangle(cornerRadius: 5, style: .continuous).stroke(palette.hairline, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
    }
    .padding(.vertical, 2)
  }
}
