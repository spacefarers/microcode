import AuthenticationServices
import MicrocodeCore
import SwiftUI

#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

@MainActor
private final class WebAuthPresentationHelper: NSObject, ASWebAuthenticationPresentationContextProviding {
  private var activeSession: ASWebAuthenticationSession?

  func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
    #if os(iOS)
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    if let scene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first {
      if let window = scene.windows.first(where: \.isKeyWindow) ?? scene.windows.first {
        return window
      }
      return UIWindow(windowScene: scene)
    }
    return UIWindow()
    #else
    return NSApp.keyWindow ?? NSApplication.shared.mainWindow ?? NSApplication.shared.windows.first ?? NSWindow()
    #endif
  }

  func authenticate(url: URL, callbackScheme: String = "microcode") async throws -> URL {
    try await withCheckedThrowingContinuation { continuation in
      let session = ASWebAuthenticationSession(
        url: url,
        callbackURLScheme: callbackScheme
      ) { [weak self] callbackURL, error in
        Task { @MainActor in
          self?.activeSession = nil
          if let error {
            continuation.resume(throwing: error)
          } else if let callbackURL {
            continuation.resume(returning: callbackURL)
          } else {
            continuation.resume(
              throwing: MicrocodeError.auth("Google sign-in did not return a callback URL.")
            )
          }
        }
      }
      session.presentationContextProvider = self
      session.prefersEphemeralWebBrowserSession = false
      activeSession = session
      if !session.start() {
        activeSession = nil
        continuation.resume(
          throwing: MicrocodeError.auth("Could not open the sign-in window.")
        )
      }
    }
  }
}

public struct ConnectSignInSheet: View {
  private enum Field: Hashable {
    case email
    case code
    case password
  }

  private let client: MicrocodeClient
  private let onSignedIn: (() -> Void)?
  private let onDismiss: (() -> Void)?

  @Environment(\.consolePalette) private var palette
  @Environment(\.dismiss) private var dismiss

  @State private var email = ""
  @State private var code = ""
  @State private var password = ""
  @State private var usePassword = false
  @State private var localError: String?
  @State private var oauthBusy = false
  @State private var didNotifySignedIn = false
  @State private var webAuthHelper = WebAuthPresentationHelper()
  @FocusState private var focusedField: Field?

  public init(
    client: MicrocodeClient,
    onSignedIn: (() -> Void)? = nil,
    onDismiss: (() -> Void)? = nil
  ) {
    self.client = client
    self.onSignedIn = onSignedIn
    self.onDismiss = onDismiss
  }

  private var isBusy: Bool {
    client.clerkAuth.busy || oauthBusy
  }

  private var isEnteringEmailCode: Bool {
    if case .needsEmailCode = client.clerkAuth.step {
      return !usePassword
    }
    return false
  }

  private var sentCodeEmail: String {
    if case .needsEmailCode(let target) = client.clerkAuth.step {
      return target
    }
    return email.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private var secondFactorMessage: String? {
    if case .needsSecondFactor(let strategy) = client.clerkAuth.step {
      return "Two-factor verification (\(strategy)) is required. Continue with Google to finish signing in."
    }
    return nil
  }

  private var displayedError: String? {
    if let localError, !localError.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      return friendlyConnectError(localError)
    }
    if let authError = client.clerkAuth.lastError,
      !authError.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    {
      return friendlyConnectError(authError)
    }
    return secondFactorMessage
  }

  public var body: some View {
    VStack(spacing: 0) {
      header
      Rectangle().fill(palette.hairline).frame(height: 1)
      ScrollView {
        VStack(alignment: .leading, spacing: 18) {
          googleButton
          orDivider
          if let error = displayedError {
            connectErrorBanner(error, palette: palette)
          }
          emailSection
        }
        .padding(20)
        .frame(maxWidth: 440, alignment: .leading)
        .frame(maxWidth: .infinity, alignment: .center)
      }
    }
    .background(palette.canvas)
    #if os(macOS)
    .frame(minWidth: 380, idealWidth: 440, minHeight: 340)
    #endif
    .onChange(of: client.clerkAuth.isSignedIn) { _, signedIn in
      if signedIn {
        notifySignedInOnce()
      }
    }
    .onAppear {
      if client.clerkAuth.isSignedIn {
        notifySignedInOnce()
      }
    }
  }

  private var header: some View {
    HStack(alignment: .top, spacing: 12) {
      VStack(alignment: .leading, spacing: 3) {
        Text("Microcode Connect")
          .font(ConsoleFont.sans(17, weight: .semibold))
          .foregroundStyle(palette.text)
        Text("Access your linked machines from anywhere.")
          .font(ConsoleFont.sans(12))
          .foregroundStyle(palette.textMuted)
      }
      Spacer(minLength: 8)
      Button("Close") {
        close()
      }
      .buttonStyle(.plain)
      .font(ConsoleFont.sans(13, weight: .medium))
      .foregroundStyle(palette.textMuted)
      .padding(.horizontal, 10)
      .padding(.vertical, 6)
      .background(palette.surface)
      .overlay(
        RoundedRectangle(cornerRadius: 8, style: .continuous)
          .stroke(palette.hairlineStrong, lineWidth: 1)
      )
      .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
    }
    .padding(.horizontal, 20)
    .padding(.vertical, 16)
  }

  private var googleButton: some View {
    Button {
      startGoogleSignIn()
    } label: {
      HStack(spacing: 10) {
        if oauthBusy {
          ProgressView()
            .controlSize(.small)
            .tint(palette.accentForeground)
        } else {
          Text("G")
            .font(ConsoleFont.sans(14, weight: .bold))
            .frame(width: 18, height: 18)
        }
        Text("Continue with Google")
          .font(ConsoleFont.sans(14, weight: .semibold))
      }
      .frame(maxWidth: .infinity)
      .padding(.vertical, 11)
      .background(palette.ember.opacity(isBusy ? 0.6 : 1))
      .foregroundStyle(palette.accentForeground)
      .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }
    .buttonStyle(.plain)
    .disabled(isBusy)
  }

  private var orDivider: some View {
    HStack(spacing: 12) {
      Rectangle().fill(palette.hairline).frame(height: 1)
      Text("or")
        .font(ConsoleFont.sans(12))
        .foregroundStyle(palette.textMuted)
      Rectangle().fill(palette.hairline).frame(height: 1)
    }
  }

  @ViewBuilder
  private var emailSection: some View {
    VStack(alignment: .leading, spacing: 12) {
      if isEnteringEmailCode {
        VStack(alignment: .leading, spacing: 4) {
          Text("Enter verification code")
            .font(ConsoleFont.sans(13, weight: .medium))
            .foregroundStyle(palette.text)
          Text("We sent a code to \(sentCodeEmail).")
            .font(ConsoleFont.sans(12))
            .foregroundStyle(palette.textMuted)
        }

        styledInputContainer(focused: focusedField == .code) {
          TextField("123456", text: $code)
            .textFieldStyle(.plain)
            .font(ConsoleFont.mono(15, weight: .medium))
            .focused($focusedField, equals: .code)
            .textContentType(.oneTimeCode)
            .autocorrectionDisabled()
            #if os(iOS)
            .keyboardType(.numberPad)
            .textInputAutocapitalization(.never)
            #endif
            .submitLabel(.done)
            .onSubmit { verifyCode() }
        }

        HStack(spacing: 10) {
          Button("Back") {
            code = ""
            localError = nil
            client.clerkAuth.lastError = nil
            client.clerkAuth.step = .idle
            focusedField = .email
          }
          .buttonStyle(ConnectSecondaryButtonStyle())
          .disabled(isBusy)

          Button {
            verifyCode()
          } label: {
            HStack(spacing: 6) {
              if client.clerkAuth.busy {
                ProgressView()
                  .controlSize(.small)
              }
              Text("Verify")
            }
            .frame(maxWidth: .infinity)
          }
          .buttonStyle(EmberButtonStyle())
          .disabled(isBusy || code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      } else {
        VStack(alignment: .leading, spacing: 6) {
          Text("Email")
            .font(ConsoleFont.sans(12, weight: .medium))
            .foregroundStyle(palette.textMuted)
          styledInputContainer(focused: focusedField == .email) {
            TextField("you@example.com", text: $email)
              .textFieldStyle(.plain)
              .font(ConsoleFont.sans(14))
              .focused($focusedField, equals: .email)
              .textContentType(.emailAddress)
              .autocorrectionDisabled()
              #if os(iOS)
              .keyboardType(.emailAddress)
              .textInputAutocapitalization(.never)
              #endif
              .submitLabel(usePassword ? .next : .continue)
              .onSubmit {
                if usePassword {
                  focusedField = .password
                } else {
                  sendEmailCode()
                }
              }
          }
        }

        if usePassword {
          VStack(alignment: .leading, spacing: 6) {
            Text("Password")
              .font(ConsoleFont.sans(12, weight: .medium))
              .foregroundStyle(palette.textMuted)
            styledInputContainer(focused: focusedField == .password) {
              SecureField("Password", text: $password)
                .textFieldStyle(.plain)
                .font(ConsoleFont.sans(14))
                .focused($focusedField, equals: .password)
                .textContentType(.password)
                .submitLabel(.go)
                .onSubmit { signInWithPassword() }
            }
          }
        }

        Button {
          if usePassword {
            signInWithPassword()
          } else {
            sendEmailCode()
          }
        } label: {
          HStack(spacing: 8) {
            if client.clerkAuth.busy {
              ProgressView()
                .controlSize(.small)
            }
            Text(usePassword ? "Sign in" : "Send sign-in code")
              .font(ConsoleFont.sans(13, weight: .medium))
          }
          .frame(maxWidth: .infinity)
          .padding(.vertical, 10)
          .background(palette.surface)
          .foregroundStyle(palette.text)
          .overlay(
            RoundedRectangle(cornerRadius: 9, style: .continuous)
              .stroke(palette.hairlineStrong, lineWidth: 1)
          )
          .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
        }
        .buttonStyle(.plain)
        .disabled(isEmailSubmitDisabled)

        HStack {
          Spacer()
          Button(usePassword ? "Use email code instead" : "Use password instead") {
            withAnimation(.easeInOut(duration: 0.18)) {
              usePassword.toggle()
              localError = nil
              client.clerkAuth.lastError = nil
              if !usePassword {
                password = ""
              }
            }
          }
          .buttonStyle(.plain)
          .font(ConsoleFont.sans(12, weight: .medium))
          .foregroundStyle(palette.textMuted)
          Spacer()
        }
        .padding(.top, 2)
      }
    }
    .animation(.easeInOut(duration: 0.2), value: isEnteringEmailCode)
  }

  private var isEmailSubmitDisabled: Bool {
    if isBusy { return true }
    if email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return true }
    if usePassword && password.isEmpty { return true }
    return false
  }

  private func styledInputContainer<Content: View>(
    focused: Bool,
    @ViewBuilder content: () -> Content
  ) -> some View {
    content()
      .padding(.horizontal, 12)
      .padding(.vertical, 10)
      .background(palette.surface)
      .overlay(
        RoundedRectangle(cornerRadius: 9, style: .continuous)
          .stroke(focused ? palette.ember : palette.hairlineStrong, lineWidth: focused ? 1.5 : 1)
      )
      .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
  }

  private func startGoogleSignIn() {
    focusedField = nil
    localError = nil
    client.clerkAuth.lastError = nil
    oauthBusy = true
    Task {
      defer { oauthBusy = false }
      do {
        let authURL = try await client.clerkAuth.startGoogleOAuth()
        let callbackURL = try await webAuthHelper.authenticate(
          url: authURL,
          callbackScheme: "microcode"
        )
        try await client.clerkAuth.completeOAuth(callbackURL: callbackURL)
        await client.refreshCloudEnvironments()
        if client.clerkAuth.isSignedIn {
          notifySignedInOnce()
        }
      } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
        return
      } catch {
        localError = error.localizedDescription
      }
    }
  }

  private func sendEmailCode() {
    focusedField = nil
    localError = nil
    Task {
      do {
        try await client.clerkAuth.startEmailCode(email: email)
        focusedField = .code
      } catch {
        // Error is exposed via client.clerkAuth.lastError.
      }
    }
  }

  private func verifyCode() {
    focusedField = nil
    localError = nil
    Task {
      do {
        try await client.clerkAuth.verifyEmailCode(code)
        if client.clerkAuth.isSignedIn {
          await client.refreshCloudEnvironments()
          notifySignedInOnce()
        }
      } catch {
        // Error is exposed via client.clerkAuth.lastError.
      }
    }
  }

  private func signInWithPassword() {
    focusedField = nil
    localError = nil
    Task {
      do {
        try await client.clerkAuth.signInWithPassword(email: email, password: password)
        if client.clerkAuth.isSignedIn {
          await client.refreshCloudEnvironments()
          notifySignedInOnce()
        }
      } catch {
        // Error is exposed via client.clerkAuth.lastError.
      }
    }
  }

  private func notifySignedInOnce() {
    guard !didNotifySignedIn else { return }
    didNotifySignedIn = true
    onSignedIn?()
    onDismiss?()
  }

  private func close() {
    if let onDismiss {
      onDismiss()
    } else {
      dismiss()
    }
  }
}

public struct CloudEnvironmentRows: View {
  private let client: MicrocodeClient
  private let showsUnlink: Bool
  private let onSelect: ((RelayEnvironment) -> Void)?

  @Environment(\.consolePalette) private var palette
  @State private var pendingUnlink: RelayEnvironment?

  public init(
    client: MicrocodeClient,
    showsUnlink: Bool = false,
    onSelect: ((RelayEnvironment) -> Void)? = nil
  ) {
    self.client = client
    self.showsUnlink = showsUnlink
    self.onSelect = onSelect
  }

  public var body: some View {
    Group {
      if client.cloudEnvironments.isEmpty {
        emptyState
      } else {
        VStack(spacing: 8) {
          ForEach(client.cloudEnvironments) { env in
            environmentRow(env)
          }
        }
      }
    }
    .confirmationDialog(
      "Deregister \"\(pendingUnlink?.label ?? "machine")\"?",
      isPresented: Binding(
        get: { pendingUnlink != nil },
        set: { isPresented in
          if !isPresented { pendingUnlink = nil }
        }
      ),
      titleVisibility: .visible
    ) {
      Button("Deregister", role: .destructive) {
        guard let target = pendingUnlink else { return }
        pendingUnlink = nil
        Task { await client.unlinkRelayEnvironment(target) }
      }
      Button("Cancel", role: .cancel) {
        pendingUnlink = nil
      }
    } message: {
      Text("Removes this machine from your Microcode Connect account. You can link it again later.")
    }
  }

  private var emptyState: some View {
    HStack(spacing: 10) {
      if client.cloudLoading {
        ProgressView()
          .controlSize(.small)
        Text("Loading linked machines…")
          .font(ConsoleFont.sans(13))
          .foregroundStyle(palette.textMuted)
      } else {
        Image(systemName: "server.rack")
          .font(.system(size: 13))
          .foregroundStyle(palette.textMuted)
        Text("No linked machines yet")
          .font(ConsoleFont.sans(13))
          .foregroundStyle(palette.textMuted)
      }
      Spacer(minLength: 0)
    }
    .padding(14)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(palette.surface)
    .overlay(
      RoundedRectangle(cornerRadius: 10, style: .continuous)
        .stroke(palette.hairline, lineWidth: 1)
    )
    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
  }

  private func environmentRow(_ env: RelayEnvironment) -> some View {
    let active = isActive(env)
    let connecting = isConnecting(env)
    return HStack(spacing: 6) {
      Button {
        if let onSelect {
          onSelect(env)
        } else {
          Task { await client.connectRelay(env) }
        }
      } label: {
        HStack(spacing: 12) {
          Circle()
            .fill(env.online == true ? palette.success : palette.textMuted.opacity(0.45))
            .frame(width: 8, height: 8)
          Image(systemName: "server.rack")
            .font(.system(size: 13))
            .foregroundStyle(active ? palette.text : palette.textMuted)
            .frame(width: 18)
          VStack(alignment: .leading, spacing: 2) {
            Text(env.label)
              .font(ConsoleFont.sans(13, weight: .medium))
              .foregroundStyle(palette.text)
              .lineLimit(1)
            Text(subtitle(for: env, active: active, connecting: connecting))
              .font(ConsoleFont.sans(11))
              .foregroundStyle(palette.textMuted)
              .lineLimit(2)
          }
          Spacer(minLength: 8)
          if connecting {
            ProgressView()
              .controlSize(.small)
          } else if active {
            Image(systemName: "checkmark")
              .font(.system(size: 12, weight: .semibold))
              .foregroundStyle(palette.success)
          } else {
            Image(systemName: "chevron.right")
              .font(.system(size: 11, weight: .semibold))
              .foregroundStyle(palette.textMuted)
          }
        }
        .padding(.vertical, 10)
        .padding(.leading, 12)
        .padding(.trailing, showsUnlink ? 4 : 12)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)

      if showsUnlink {
        Menu {
          Button("Deregister…", role: .destructive) {
            pendingUnlink = env
          }
        } label: {
          Image(systemName: "ellipsis")
            .font(.system(size: 13))
            .foregroundStyle(palette.textMuted)
            .frame(width: 28, height: 28)
            .contentShape(Rectangle())
        }
        #if os(macOS)
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        #endif
        .accessibilityLabel("Actions for \(env.label)")
        .padding(.trailing, 6)
      }
    }
    .background(palette.surface)
    .overlay(
      RoundedRectangle(cornerRadius: 10, style: .continuous)
        .stroke(active ? palette.hairlineStrong : palette.hairline, lineWidth: 1)
    )
    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
  }

  private func isActive(_ env: RelayEnvironment) -> Bool {
    client.activeConnectionMethod == "relay"
      && client.activeRelayEnvironment?.id == env.id
      && client.phase == .live
  }

  private func isConnecting(_ env: RelayEnvironment) -> Bool {
    client.activeConnectionMethod == "relay"
      && client.activeRelayEnvironment?.id == env.id
      && client.phase == .connecting
  }

  private func subtitle(for env: RelayEnvironment, active: Bool, connecting: Bool) -> String {
    if active { return "Connected" }
    if connecting { return "Connecting…" }
    if env.online == true { return "Online" }
    if env.offlineReason == "tunnel_released" { return "Tunnel released" }
    if let message = env.statusMessage?.trimmingCharacters(in: .whitespacesAndNewlines), !message.isEmpty {
      return message
    }
    return "Offline"
  }
}

public struct HostRequestsSection: View {
  private let client: MicrocodeClient

  @Environment(\.consolePalette) private var palette
  @State private var busyRequestIds: Set<String> = []

  public init(client: MicrocodeClient) {
    self.client = client
  }

  public var body: some View {
    if client.hostRequests.isEmpty {
      EmptyView()
    } else {
      VStack(alignment: .leading, spacing: 10) {
        Text("Machines waiting to join")
          .font(ConsoleFont.sans(13, weight: .semibold))
          .foregroundStyle(palette.text)

        VStack(spacing: 8) {
          ForEach(client.hostRequests) { req in
            requestRow(req)
          }
        }
      }
    }
  }

  private func requestRow(_ req: RelayHostRequest) -> some View {
    let busy = busyRequestIds.contains(req.id)
    let metadata = [req.platform, req.arch, req.version]
      .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
      .filter { !$0.isEmpty }
      .joined(separator: " · ")

    return VStack(alignment: .leading, spacing: 10) {
      HStack(alignment: .top, spacing: 10) {
        Image(systemName: "desktopcomputer")
          .font(.system(size: 14))
          .foregroundStyle(req.keyMatches ? palette.textMuted : palette.ember)
          .padding(.top, 2)
        VStack(alignment: .leading, spacing: 2) {
          Text(req.hostName)
            .font(ConsoleFont.sans(13, weight: .semibold))
            .foregroundStyle(palette.text)
          if !metadata.isEmpty {
            Text(metadata)
              .font(ConsoleFont.sans(11))
              .foregroundStyle(palette.textMuted)
          }
          if let location = req.locationLabel?.trimmingCharacters(in: .whitespacesAndNewlines),
            !location.isEmpty
          {
            Text(location)
              .font(ConsoleFont.sans(11))
              .foregroundStyle(palette.textMuted)
          }
        }
        Spacer(minLength: 0)
      }

      if req.keyMatches, let code = req.verificationCode, !code.isEmpty {
        HStack(spacing: 8) {
          Text("Code")
            .font(ConsoleFont.sans(11, weight: .medium))
            .foregroundStyle(palette.textMuted)
          Text(code)
            .font(ConsoleFont.mono(13, weight: .semibold))
            .foregroundStyle(palette.text)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(palette.codeSlab)
            .overlay(
              RoundedRectangle(cornerRadius: 6, style: .continuous)
                .stroke(palette.hairlineStrong, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
        }
      } else if !req.keyMatches {
        connectErrorBanner(
          "This machine's key does not match its thumbprint. Do not approve it unless you regenerate the request.",
          palette: palette
        )
      }

      HStack(spacing: 8) {
        Spacer(minLength: 0)
        if busy {
          ProgressView()
            .controlSize(.small)
        }
        Button("Reject") {
          handleReject(req)
        }
        .buttonStyle(ConnectSecondaryButtonStyle())
        .disabled(busy)

        if req.keyMatches {
          Button("Add machine") {
            handleApprove(req)
          }
          .buttonStyle(EmberButtonStyle())
          .disabled(busy)
        }
      }
    }
    .padding(12)
    .background(palette.surface)
    .overlay(
      RoundedRectangle(cornerRadius: 10, style: .continuous)
        .stroke(req.keyMatches ? palette.hairlineStrong : palette.ember.opacity(0.45), lineWidth: 1)
    )
    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
  }

  private func handleApprove(_ req: RelayHostRequest) {
    busyRequestIds.insert(req.id)
    Task {
      defer { busyRequestIds.remove(req.id) }
      await client.approveHostRequest(req)
    }
  }

  private func handleReject(_ req: RelayHostRequest) {
    busyRequestIds.insert(req.id)
    Task {
      defer { busyRequestIds.remove(req.id) }
      await client.rejectHostRequest(req)
    }
  }
}

public struct MicrocodeConnectAccountSheet: View {
  private let client: MicrocodeClient
  private let onDismiss: (() -> Void)?

  @Environment(\.consolePalette) private var palette
  @Environment(\.dismiss) private var dismiss

  public init(client: MicrocodeClient, onDismiss: (() -> Void)? = nil) {
    self.client = client
    self.onDismiss = onDismiss
  }

  public var body: some View {
    Group {
      if !client.clerkAuth.isSignedIn {
        ConnectSignInSheet(
          client: client,
          onSignedIn: { Task { await client.refreshCloudEnvironments() } },
          onDismiss: onDismiss
        )
      } else {
        signedInBody
      }
    }
    .task {
      if client.clerkAuth.isSignedIn {
        await client.refreshCloudEnvironments()
      }
    }
  }

  private var signedInBody: some View {
    VStack(spacing: 0) {
      header
      Rectangle().fill(palette.hairline).frame(height: 1)
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          accountCard
          if let error = client.cloudError, !error.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            connectErrorBanner(friendlyConnectError(error), palette: palette)
          }
          HostRequestsSection(client: client)
          VStack(alignment: .leading, spacing: 10) {
            Text("Registered servers")
              .font(ConsoleFont.sans(13, weight: .semibold))
              .foregroundStyle(palette.text)
            CloudEnvironmentRows(
              client: client,
              showsUnlink: true,
              onSelect: { env in
                Task {
                  await client.connectRelay(env)
                  close()
                }
              }
            )
          }
        }
        .padding(20)
        .frame(maxWidth: 520, alignment: .leading)
        .frame(maxWidth: .infinity, alignment: .center)
      }
    }
    .background(palette.canvas)
    #if os(macOS)
    .frame(minWidth: 420, idealWidth: 480, minHeight: 380)
    #endif
  }

  private var header: some View {
    HStack(spacing: 10) {
      Text("Microcode Connect")
        .font(ConsoleFont.sans(16, weight: .semibold))
        .foregroundStyle(palette.text)
      Spacer(minLength: 8)
      Button {
        Task { await client.refreshCloudEnvironments() }
      } label: {
        HStack(spacing: 5) {
          if client.cloudLoading {
            ProgressView()
              .controlSize(.small)
          } else {
            Image(systemName: "arrow.clockwise")
              .font(.system(size: 12, weight: .medium))
          }
          Text("Refresh")
            .font(ConsoleFont.sans(12, weight: .medium))
        }
        .foregroundStyle(palette.textMuted)
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(palette.surface)
        .overlay(
          RoundedRectangle(cornerRadius: 8, style: .continuous)
            .stroke(palette.hairlineStrong, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
      }
      .buttonStyle(.plain)
      .disabled(client.cloudLoading)

      Button("Close") {
        close()
      }
      .buttonStyle(.plain)
      .font(ConsoleFont.sans(12, weight: .medium))
      .foregroundStyle(palette.textMuted)
      .padding(.horizontal, 10)
      .padding(.vertical, 6)
      .background(palette.surface)
      .overlay(
        RoundedRectangle(cornerRadius: 8, style: .continuous)
          .stroke(palette.hairlineStrong, lineWidth: 1)
      )
      .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
    }
    .padding(.horizontal, 20)
    .padding(.vertical, 14)
  }

  private var accountCard: some View {
    let account = client.clerkAuth.account
    let displayName = nonEmpty(account?.fullName) ?? nonEmpty(account?.email) ?? "Signed in"
    let secondaryEmail = nonEmpty(account?.email).flatMap { $0 == displayName ? nil : $0 }
    let initial = String(displayName.prefix(1)).uppercased()

    return HStack(spacing: 12) {
      ZStack {
        Circle()
          .fill(palette.ember.opacity(0.16))
        Text(initial.isEmpty ? "M" : initial)
          .font(ConsoleFont.sans(15, weight: .semibold))
          .foregroundStyle(palette.ember)
      }
      .frame(width: 36, height: 36)

      VStack(alignment: .leading, spacing: 2) {
        Text(displayName)
          .font(ConsoleFont.sans(13, weight: .semibold))
          .foregroundStyle(palette.text)
          .lineLimit(1)
        if let secondaryEmail {
          Text(secondaryEmail)
            .font(ConsoleFont.sans(12))
            .foregroundStyle(palette.textMuted)
            .lineLimit(1)
        }
      }

      Spacer(minLength: 8)

      Button("Sign out") {
        Task { await client.signOutConnect() }
      }
      .buttonStyle(ConnectSecondaryButtonStyle())
      .disabled(client.clerkAuth.busy)
    }
    .padding(12)
    .background(palette.surface)
    .overlay(
      RoundedRectangle(cornerRadius: 10, style: .continuous)
        .stroke(palette.hairline, lineWidth: 1)
    )
    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
  }

  private func nonEmpty(_ value: String?) -> String? {
    guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
      return nil
    }
    return trimmed
  }

  private func close() {
    if let onDismiss {
      onDismiss()
    } else {
      dismiss()
    }
  }
}

private struct ConnectSecondaryButtonStyle: ButtonStyle {
  @Environment(\.consolePalette) private var palette
  @Environment(\.isEnabled) private var isEnabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(ConsoleFont.sans(12, weight: .medium))
      .foregroundStyle(palette.text.opacity(isEnabled ? 1 : 0.5))
      .padding(.horizontal, 12)
      .padding(.vertical, 7)
      .background(palette.surface.opacity(configuration.isPressed ? 0.75 : 1))
      .overlay(
        RoundedRectangle(cornerRadius: 8, style: .continuous)
          .stroke(palette.hairlineStrong, lineWidth: 1)
      )
      .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
  }
}

private func connectErrorBanner(_ message: String, palette: ConsolePalette) -> some View {
  HStack(alignment: .top, spacing: 8) {
    Image(systemName: "exclamationmark.circle.fill")
      .font(.system(size: 13))
      .foregroundStyle(palette.ember)
      .padding(.top, 1)
    Text(message)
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
  .overlay(
    RoundedRectangle(cornerRadius: 10, style: .continuous)
      .stroke(palette.ember.opacity(0.32), lineWidth: 1)
  )
  .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
}

private func friendlyConnectError(_ raw: String) -> String {
  let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
  if trimmed.hasPrefix("HTTP "),
    let colon = trimmed.firstIndex(of: ":"),
    let status = Int(
      trimmed[trimmed.index(trimmed.startIndex, offsetBy: 5)..<colon]
        .trimmingCharacters(in: .whitespaces)
    )
  {
    let body = String(trimmed[trimmed.index(after: colon)...])
    return RelayVerification.humanReadableError(status: status, body: body)
  }
  if trimmed.hasPrefix("{") && (trimmed.contains("\"_tag\"") || trimmed.contains("\"traceId\"") || trimmed.contains("\"errors\"")) {
    return RelayVerification.humanReadableError(status: 0, body: trimmed)
      .replacingOccurrences(of: "Relay request failed (HTTP 0).", with: "Something went wrong. Please try again.")
  }
  return trimmed
}
