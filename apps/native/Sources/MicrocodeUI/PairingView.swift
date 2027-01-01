import MicrocodeCore
import SwiftUI

public struct SplashView: View {
  @Environment(\.consolePalette) private var palette

  public init() {}

  public var body: some View {
    ZStack {
      palette.canvas.ignoresSafeArea()
      BrandMark(size: 56)
    }
  }
}

public struct PairingView: View {
  private enum Field: Hashable {
    case host
    case code
  }

  @Bindable var client: MicrocodeClient
  @State private var host = ProductIdentity.defaultPairingHost
  @State private var code = ""
  @State private var showConnectSignIn = false
  @State private var showAccountSheet = false
  @FocusState private var focusedField: Field?
  @Environment(\.consolePalette) private var palette

  public init(client: MicrocodeClient) {
    self.client = client
  }

  public var body: some View {
    Group {
      if client.presentation.os == "ios" {
        iosForm
      } else {
        macForm
      }
    }
    .task {
      if client.clerkAuth.isSignedIn && client.cloudEnvironments.isEmpty {
        await client.refreshCloudEnvironments()
      }
    }
    .sheet(isPresented: $showConnectSignIn) {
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
    .sheet(isPresented: $showAccountSheet) {
      MicrocodeConnectAccountSheet(
        client: client,
        onDismiss: {
          showAccountSheet = false
        }
      )
    }
  }

  private var macForm: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 18) {
        Text(PairingCopy.addEnvironmentDesktop)
          .font(ConsoleFont.sans(18, weight: .semibold))
        Text(PairingCopy.pairAnother)
          .font(ConsoleFont.sans(13))
          .foregroundStyle(palette.textMuted)
        connectSection(cornerRadius: 10)
        Rectangle().fill(palette.hairline).frame(height: 1)
        Text(PairingCopy.orAddressAndCode)
          .font(ConsoleFont.sans(12, weight: .medium))
          .foregroundStyle(palette.textMuted)
        HStack(alignment: .top, spacing: 12) {
          field(PairingCopy.host, placeholder: "backend.example.com", text: $host, focus: .host)
          field(PairingCopy.pairingCode, placeholder: PairingCopy.pairingCodePlaceholder, text: $code, focus: .code)
            .frame(width: 148)
        }
        Text(PairingCopy.pasteURL)
          .font(ConsoleFont.sans(11))
          .foregroundStyle(palette.textMuted)
        if let error = client.lastError {
          errorBanner(error)
        }
        connectRow(title: PairingCopy.addEnvironment)
      }
      .padding(24)
      .frame(maxWidth: 560, alignment: .leading)
      .background(palette.slab)
      .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(palette.hairlineStrong, lineWidth: 1))
      .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
      .padding(24)
      .frame(maxWidth: .infinity, alignment: .center)
    }
  }

  private var iosForm: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 20) {
        Text(PairingCopy.addEnvironment)
          .font(ConsoleFont.sans(28, weight: .semibold))
        connectSection(cornerRadius: ConsoleShape.composerRadius)
        VStack(spacing: 10) {
          Image(systemName: "qrcode.viewfinder")
            .font(.system(size: 32, weight: .light))
            .foregroundStyle(palette.textMuted)
          Text("Paste a pairing URL or use code")
            .font(ConsoleFont.sans(14, weight: .medium))
            .multilineTextAlignment(.center)
          Text("QR scanner coming soon. \(PairingCopy.scanHint)")
            .font(ConsoleFont.sans(12))
            .foregroundStyle(palette.textMuted)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 16)
        }
        .padding(.vertical, 24)
        .padding(.horizontal, 12)
        .frame(maxWidth: .infinity)
        .frame(minHeight: 136)
        .background(palette.surface)
        .overlay(RoundedRectangle(cornerRadius: ConsoleShape.composerRadius, style: .continuous).stroke(palette.hairline, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: ConsoleShape.composerRadius, style: .continuous))
        Text(PairingCopy.orAddressAndCode)
          .font(ConsoleFont.sans(13, weight: .medium))
          .foregroundStyle(palette.textMuted)
          .padding(.horizontal, 4)
        VStack(spacing: 0) {
          iosRow(PairingCopy.address, placeholder: PairingCopy.addressPlaceholder, text: $host, focus: .host)
          Rectangle().fill(palette.hairline).frame(height: 1).padding(.leading, 16)
          iosRow(PairingCopy.code, placeholder: PairingCopy.pairingCode, text: $code, focus: .code)
        }
        .background(palette.surface)
        .overlay(
          RoundedRectangle(cornerRadius: ConsoleShape.composerRadius, style: .continuous)
            .stroke(focusedField == nil ? palette.hairline : palette.ember.opacity(0.65), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: ConsoleShape.composerRadius, style: .continuous))
        if let error = client.lastError {
          errorBanner(error)
        } else {
          Text(PairingCopy.localNetwork)
            .frame(maxWidth: .infinity, alignment: .leading)
            .font(ConsoleFont.sans(13))
            .foregroundStyle(palette.textMuted)
            .padding(.horizontal, 4)
        }
        connectRow(title: PairingCopy.connect)
      }
      .padding(20)
      .frame(maxWidth: 520, alignment: .leading)
      .frame(maxWidth: .infinity, alignment: .center)
    }
    .duoClearSideBar()
  }

  @ViewBuilder
  private func connectSection(cornerRadius: CGFloat) -> some View {
    if client.clerkAuth.isSignedIn {
      VStack(alignment: .leading, spacing: 12) {
        Text(ProductIdentity.connectProductName)
          .font(ConsoleFont.sans(13, weight: .medium))
          .foregroundStyle(palette.textMuted)
          .padding(.horizontal, 4)
        connectAccountRow(cornerRadius: cornerRadius)
        if !client.hostRequests.isEmpty {
          HostRequestsSection(client: client)
        }
        CloudEnvironmentRows(client: client) { env in
          Task { await client.connectRelay(env) }
        }
      }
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
      .padding(16)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(palette.surface)
      .overlay(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous).stroke(palette.hairline, lineWidth: 1))
      .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
    }
  }

  private func connectAccountRow(cornerRadius: CGFloat) -> some View {
    let rawEmail = client.clerkAuth.account?.email?.trimmingCharacters(in: .whitespacesAndNewlines)
    let label = (rawEmail?.isEmpty == false ? rawEmail : nil) ?? "Signed in"
    return ViewThatFits(in: .horizontal) {
      HStack(spacing: 10) {
        accountLabel(label)
        Spacer(minLength: 8)
        accountActionButtons
      }
      VStack(alignment: .leading, spacing: 10) {
        accountLabel(label)
        accountActionButtons
      }
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(palette.surface)
    .overlay(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous).stroke(palette.hairline, lineWidth: 1))
    .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
  }

  private func accountLabel(_ text: String) -> some View {
    HStack(spacing: 8) {
      Circle()
        .fill(palette.success)
        .frame(width: 7, height: 7)
      Text(text)
        .font(ConsoleFont.sans(13, weight: .medium))
        .lineLimit(1)
        .truncationMode(.middle)
    }
  }

  private var accountActionButtons: some View {
    HStack(spacing: 8) {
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

      Button("Manage") {
        showAccountSheet = true
      }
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
  }

  private func connectRow(title: String) -> some View {
    let busy = client.phase == .pairing || client.phase == .connecting
    return HStack(spacing: 10) {
      Button(title) {
        focusedField = nil
        Task { await client.pair(host: host, code: code) }
      }
      .buttonStyle(EmberButtonStyle())
      .disabled(
        host.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
          || code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
          || busy
      )
      if busy {
        ProgressView()
          .controlSize(.small)
        Text(client.statusText)
          .font(ConsoleFont.sans(12))
          .foregroundStyle(palette.textMuted)
      }
    }
  }

  private func errorBanner(_ message: String) -> some View {
    HStack(alignment: .top, spacing: 8) {
      Image(systemName: "exclamationmark.circle.fill")
        .font(.system(size: 13))
        .foregroundStyle(palette.ember)
        .padding(.top, 1)
      Text(friendlyError(message))
        .font(ConsoleFont.sans(12))
        .foregroundStyle(palette.text)
        .lineLimit(nil)
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
      Spacer(minLength: 0)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.horizontal, 12)
    .padding(.vertical, 10)
    .background(palette.ember.opacity(0.08))
    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(palette.ember.opacity(0.32), lineWidth: 1))
    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
  }

  private func friendlyError(_ raw: String) -> String {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.hasPrefix("HTTP "),
      let colon = trimmed.firstIndex(of: ":"),
      let status = Int(trimmed[trimmed.index(trimmed.startIndex, offsetBy: 5)..<colon].trimmingCharacters(in: .whitespaces))
    {
      let body = String(trimmed[trimmed.index(after: colon)...])
      return EnvironmentHTTP.humanReadableError(status: status, body: body)
    }
    if trimmed.hasPrefix("{") && (trimmed.contains("\"_tag\"") || trimmed.contains("\"traceId\"")) {
      return EnvironmentHTTP.humanReadableError(status: 0, body: trimmed)
        .replacingOccurrences(of: "Request failed (HTTP 0).", with: "Something went wrong. Please try again.")
    }
    return trimmed
  }

  private func field(_ title: String, placeholder: String, text: Binding<String>, focus: Field) -> some View {
    let focused = focusedField == focus
    return VStack(alignment: .leading, spacing: 4) {
      Text(title)
        .font(ConsoleFont.sans(12, weight: .medium))
      TextField(placeholder, text: text)
        .textFieldStyle(.plain)
        .focused($focusedField, equals: focus)
        .autocorrectionDisabled()
        #if os(iOS)
        .textInputAutocapitalization(.never)
        #endif
        .padding(8)
        .background(palette.canvas)
        .overlay(
          RoundedRectangle(cornerRadius: 8, style: .continuous)
            .stroke(focused ? palette.ember : palette.hairlineStrong, lineWidth: focused ? 1.5 : 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        .onChange(of: text.wrappedValue) { _, value in
          applyPaste(value, editing: text)
        }
    }
  }

  private func iosRow(_ title: String, placeholder: String, text: Binding<String>, focus: Field) -> some View {
    HStack(spacing: 12) {
      Text(title)
        .font(ConsoleFont.sans(15))
        .foregroundStyle(palette.textMuted)
        .frame(width: 72, alignment: .leading)
      TextField(placeholder, text: text)
        .textFieldStyle(.plain)
        .font(ConsoleFont.sans(15))
        .focused($focusedField, equals: focus)
        #if os(iOS)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .keyboardType(title == PairingCopy.address ? .URL : .default)
        #endif
        .onChange(of: text.wrappedValue) { _, value in
          applyPaste(value, editing: text)
        }
    }
    .padding(.horizontal, 16)
    .frame(minHeight: 48)
  }

  private func applyPaste(_ value: String, editing _: Binding<String>) {
    let split = PairingTargetResolver.splitInput(value)
    guard !split.code.isEmpty else { return }
    host = split.host
    code = split.code
  }
}

public struct WelcomeView: View {
  @Bindable var client: MicrocodeClient
  var onStart: () -> Void
  @Environment(\.consolePalette) private var palette

  public init(client: MicrocodeClient, onStart: @escaping () -> Void) {
    self.client = client
    self.onStart = onStart
  }

  public var body: some View {
    ScrollView {
      welcomeContent
        .frame(maxWidth: 640, alignment: .leading)
        .frame(maxWidth: .infinity, alignment: .center)
    }
    .safeAreaInset(edge: .bottom, spacing: 0) {
      VStack(spacing: 0) {
        Rectangle().fill(palette.hairline).frame(height: 1)
        HStack {
          Spacer()
          Button("Start") {
            client.dismissWelcome()
            onStart()
          }
          .buttonStyle(EmberButtonStyle())
        }
        .frame(maxWidth: 640)
        .padding(.horizontal, 20)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity)
      }
      .background(palette.canvas.opacity(0.96))
    }
    .background(palette.canvas)
    .duoClearSideBar()
  }

  private var welcomeContent: some View {
    VStack(alignment: .leading, spacing: 28) {
      let ready = client.providers.filter(\.ready).count
      Text(ready > 0 ? "You're set. \(ready) agents ready." : "Set up agents to start chatting.")
        .font(ConsoleFont.sans(22, weight: .semibold))
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
      VStack(alignment: .leading, spacing: 0) {
        Text("Agents")
          .font(ConsoleFont.sans(12))
          .foregroundStyle(palette.textMuted)
          .padding(.bottom, 10)
        let rows = client.providers.isEmpty ? placeholderProviders : client.providers
        ForEach(Array(rows.enumerated()), id: \.element.id) { index, provider in
          HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
              Text(provider.name).font(ConsoleFont.sans(14, weight: .medium))
              Text(provider.detail).font(ConsoleFont.sans(12)).foregroundStyle(palette.textMuted)
            }
            Spacer()
            if provider.ready {
              Label("Ready", systemImage: "checkmark")
                .font(ConsoleFont.sans(13, weight: .medium))
                .foregroundStyle(palette.success)
            } else {
              Button("Set up") {}
                .buttonStyle(EmberButtonStyle())
            }
          }
          .padding(.vertical, 10)
          if index < rows.count - 1 {
            Rectangle().fill(palette.hairline).frame(height: 1)
          }
        }
        Text("+  Add more agents")
          .font(ConsoleFont.sans(13))
          .foregroundStyle(palette.textMuted)
          .padding(.vertical, 8)
      }
      Rectangle().fill(palette.hairline).frame(height: 1)
      ViewThatFits(in: .horizontal) {
        HStack(alignment: .top, spacing: 16) {
          Text("Projects")
            .font(ConsoleFont.sans(12))
            .foregroundStyle(palette.textMuted)
            .frame(width: 72, alignment: .leading)
          projectsCopy
          Spacer(minLength: 12)
          findProjectsPill
        }
        VStack(alignment: .leading, spacing: 12) {
          Text("Projects")
            .font(ConsoleFont.sans(12))
            .foregroundStyle(palette.textMuted)
          projectsCopy
          findProjectsPill
        }
      }
    }
    .padding(.horizontal, 20)
    .padding(.vertical, 28)
  }

  private var projectsCopy: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text("Bring in your projects").font(ConsoleFont.sans(14, weight: .medium))
      Text("Microcode can read your Claude Code and Codex session history to find the folders you worked in, and their git remotes.")
        .font(ConsoleFont.sans(12))
        .foregroundStyle(palette.textMuted)
      Text("\(client.shell.projects.count) loaded")
        .font(ConsoleFont.sans(12))
        .foregroundStyle(palette.textMuted)
    }
  }

  private var findProjectsPill: some View {
    Text("Find my projects")
      .font(ConsoleFont.sans(12, weight: .medium))
      .lineLimit(1)
      .fixedSize(horizontal: true, vertical: false)
      .padding(.horizontal, 10)
      .padding(.vertical, 6)
      .background(palette.surface)
      .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(palette.hairlineStrong, lineWidth: 1))
      .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
  }

  private var placeholderProviders: [ProviderRow] {
    [
      ProviderRow(id: "claude", name: "Claude", detail: "Claude Enterprise Subscription", ready: false, model: "claude"),
      ProviderRow(id: "codex", name: "Codex", detail: "OpenAI API Key", ready: false, model: "gpt-5"),
      ProviderRow(id: "antigravity", name: "Antigravity", detail: "Not set up", ready: false, model: "antigravity"),
    ]
  }
}

public struct EmberButtonStyle: ButtonStyle {
  @Environment(\.consolePalette) private var palette
  @Environment(\.isEnabled) private var isEnabled
  public init() {}
  public func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(ConsoleFont.sans(13, weight: .medium))
      .padding(.horizontal, 14)
      .padding(.vertical, 7)
      .background(palette.ember.opacity(isEnabled ? (configuration.isPressed ? 0.85 : 1) : 0.45))
      .foregroundStyle(palette.accentForeground)
      .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
  }
}
