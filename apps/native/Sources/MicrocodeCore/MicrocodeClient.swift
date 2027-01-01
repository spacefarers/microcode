import Foundation
import Observation

public enum ConnectionPhase: String, Sendable {
  case idle
  case pairing
  case connecting
  case live
  case offline
  case blocked
}

public struct ComposerEffortOption: Identifiable, Equatable, Sendable, Hashable {
  public var id: String
  public var label: String
  public var isDefault: Bool

  public init(id: String, label: String, isDefault: Bool = false) {
    self.id = id
    self.label = label
    self.isDefault = isDefault
  }
}

public struct ComposerModelOption: Identifiable, Equatable, Sendable, Hashable {
  public var id: String { "\(providerId):\(model)" }
  public var providerId: String
  public var providerName: String
  public var model: String
  public var label: String
  public var ready: Bool
  public var isDefault: Bool
  public var effortOptions: [ComposerEffortOption]

  public init(
    providerId: String,
    providerName: String,
    model: String,
    label: String,
    ready: Bool,
    isDefault: Bool = false,
    effortOptions: [ComposerEffortOption] = []
  ) {
    self.providerId = providerId
    self.providerName = providerName
    self.model = model
    self.label = label
    self.ready = ready
    self.isDefault = isDefault
    self.effortOptions = effortOptions
  }
}

@MainActor
@Observable
public final class MicrocodeClient {
  public var phase: ConnectionPhase = .idle
  public var statusText: String = "Not connected"
  public var descriptor: EnvironmentDescriptor?
  public var shell: ShellState = .empty
  public var selectedThreadId: String?
  public var projection: ThreadProjection?
  public var draft: String = "" {
    didSet {
      if let selectedThreadId {
        setDraft(draft, for: selectedThreadId)
      }
    }
  }
  public var lastError: String?
  public var httpBaseURL: URL?
  public var filePreview: FilePreview?
  public var gitStatusText: String = ""
  public var gitStatus: GitStatusSnapshot = .empty
  public var files: [FileEntry] = []
  public var fileChildren: [String: [FileEntry]] = [:]
  public var agents: [ThreadShell] = []
  public var terminalOutput: String = ""
  public var terminalDraft: String = ""
  public var terminalOpen = false
  public var providers: [ProviderRow] = []
  public var pullRequests: [PullRequestRow] = []
  public var issues: [IssueRow] = []
  public var filesDirectory: String = ""
  public var selectedProjectId: String?
  public var selectedProvider: String?
  public var selectedModel: String?
  public var selectedEffort: String?
  public var interactionMode: String = "default"
  public var runtimeMode: String = "full-access"
  public var composingNewThread = false
  public var showWelcome = false
  public var sideChatThreadId: String?
  public var sideChatProjection: ThreadProjection?
  public var sideChatDraft: String = ""
  public var diffPreview: DiffPreview = .empty
  public var diffScope: DiffScope = .branch
  public var diffLayout: DiffLayout = .stacked
  public var diffWrap = false
  public var diffIgnoreWhitespace = true
  public var diffRefreshing = false
  public var diffError: String?
  private var gitRefreshInFlight: (cwd: String, id: UUID, task: Task<Void, Never>)?
  private var terminalId: String?
  private var terminalThreadId: String?
  private var configRequestId: RpcRequestID?
  private var configTask: Task<Void, Never>?
  private var sideChatRequestId: RpcRequestID?
  private var sideChatTask: Task<Void, Never>?
  private var threadLoadToken: Int = 0
  private var threadResyncTask: Task<Void, Never>?
  private var lastThreadResyncAt: Date = .distantPast
  private var sideChatResyncTask: Task<Void, Never>?
  private var lastSideChatResyncAt: Date = .distantPast
  private var projectionCache: [String: ThreadProjection] = [:]
  private var projectionCacheOrder: [String] = []
  private static let maxCachedProjections = 8
  private var serverModelOptions: [ComposerModelOption] = []

  public let clerkAuth = ClerkNativeAuth()
  public var relayClient: RelayClient
  public var cloudEnvironments: [RelayEnvironment] = []
  public var hostRequests: [RelayHostRequest] = []
  public var cloudLoading: Bool = false
  public var cloudError: String? = nil
  public var activeConnectionMethod: String = "direct"
  public var activeRelayEnvironment: RelayEnvironment? = nil
  public var lastRelayEnvironmentId: String? {
    didSet {
      if let lastRelayEnvironmentId, !lastRelayEnvironmentId.isEmpty {
        UserDefaults.standard.set(lastRelayEnvironmentId, forKey: Self.lastRelayEnvironmentKey)
      } else {
        UserDefaults.standard.removeObject(forKey: Self.lastRelayEnvironmentKey)
      }
    }
  }

  public let presentation: ClientPresentation
  private let http = EnvironmentHTTP()
  private let rpc = RpcSession()
  private let store: CredentialStore
  private let connectDpopKey: DpopKey
  private var access: AccessSession?
  private var dpopKey: DpopKey?
  private var wsBaseURL: URL?
  private var shellRequestId: RpcRequestID?
  private var threadRequestId: RpcRequestID?
  private var shellTask: Task<Void, Never>?
  private var threadTask: Task<Void, Never>?
  private var drafts: [String: String] = [:]
  private var draftOrder: [String] = []
  private var pendingRequestDetailsByRequestId: [String: [String: Any]] = [:]
  private var reconnectAttempt = 0
  private var connectAttemptId = UUID()
  private var tokenRenewalTask: Task<Void, Never>?

  public init(presentation: ClientPresentation, store: CredentialStore = KeychainCredentialStore()) {
    self.presentation = presentation
    self.store = store
    let resolvedKey = Self.loadOrCreateConnectDpopKey(store: store)
    self.connectDpopKey = resolvedKey
    self.dpopKey = resolvedKey
    self.relayClient = RelayClient(
      relayURL: ProductIdentity.defaultRelayURL,
      dpopKey: resolvedKey,
      clientId: ProductIdentity.relayClientId
    )
    self.lastRelayEnvironmentId = UserDefaults.standard.string(forKey: Self.lastRelayEnvironmentKey)
    let loaded = Self.loadPersistedDrafts()
    self.drafts = loaded
    self.draftOrder = Array(loaded.keys)
    self.diffIgnoreWhitespace = UserDefaults.standard.object(forKey: Self.diffIgnoreWhitespaceKey) as? Bool ?? true
  }

  public var connectedEnvironmentLabel: String {
    if activeConnectionMethod == "relay", let label = activeRelayEnvironment?.label, !label.isEmpty {
      return label
    }
    if let label = descriptor?.label, !label.isEmpty {
      return label
    }
    if let host = httpBaseURL?.host, !host.isEmpty {
      return host
    }
    return statusText
  }

  public var activePendingRequest: PendingRuntimeRequest? {
    projection?.pendingRequest ?? selectedThread?.pendingRuntimeRequest
  }

  public var availableModelOptions: [ComposerModelOption] {
    if !serverModelOptions.isEmpty {
      return serverModelOptions
    }
    return providers.map { provider in
      ComposerModelOption(
        providerId: provider.id,
        providerName: provider.name,
        model: provider.model,
        label: provider.model == provider.id ? provider.name : provider.model,
        ready: provider.ready
      )
    }
  }

  public var selectedModelOption: ComposerModelOption? {
    let options = availableModelOptions
    if let selectedProvider, let selectedModel,
      let exact = options.first(where: { $0.providerId == selectedProvider && $0.model == selectedModel })
    {
      return exact
    }
    if let selectedModel, let byModel = options.first(where: { $0.model == selectedModel }) {
      return byModel
    }
    if let selectedProvider,
      let byProvider = options.first(where: { $0.providerId == selectedProvider && $0.isDefault })
        ?? options.first(where: { $0.providerId == selectedProvider })
    {
      return byProvider
    }
    return options.first(where: { $0.ready && $0.isDefault })
      ?? options.first(where: \.ready)
      ?? options.first
  }

  public var availableEffortOptions: [ComposerEffortOption] {
    selectedModelOption?.effortOptions ?? []
  }

  public var activeModelLabel: String {
    if let selectedModel {
      return selectedModelOption?.label ?? selectedModel
    }
    if let threadModel = projection?.modelLabel, !threadModel.isEmpty {
      return threadModel
    }
    return selectedModelOption?.label
      ?? providers.first(where: \.ready)?.model
      ?? providers.first?.name
      ?? "Showcase"
  }

  public var selectedThread: ThreadShell? {
    shell.threads.first(where: { $0.id == selectedThreadId })
      ?? shell.archivedThreads.first(where: { $0.id == selectedThreadId })
  }

  public var visibleThreads: [ThreadShell] {
    shell.threads
      .filter { $0.archivedAt == nil && $0.parentThreadId == nil && !$0.sideChat }
      .sorted { left, right in
        let leftPinned = left.pinnedAt != nil
        let rightPinned = right.pinnedAt != nil
        if leftPinned != rightPinned { return leftPinned }
        if left.activityTimestamp != right.activityTimestamp {
          return left.activityTimestamp > right.activityTimestamp
        }
        return left.id < right.id
      }
  }

  public var sideChatThread: ThreadShell? {
    guard let sideChatThreadId else { return nil }
    return shell.threads.first(where: { $0.id == sideChatThreadId })
  }

  public var sideChatParentTitle: String {
    selectedThread?.title ?? projection?.title ?? "thread"
  }

  public var canOpenSideChat: Bool {
    SideChatCommands.canOpen(parent: selectedThread)
  }

  public var linkedPullRequests: [PullRequestRow] {
    selectedThread?.linkedPullRequests ?? []
  }

  public var canAddSideChatToChat: Bool {
    SideChatCommands.canAddToChat(sideChat: sideChatThread)
      || (sideChatProjection?.rows.contains(where: { $0.kind == "user_message" }) ?? false)
  }

  public var comparisonBaseRef: String {
    gitStatus.baseRef ?? "origin/main"
  }

  public var comparisonHeadRef: String {
    gitStatus.refName ?? selectedThread?.worktreePath?.split(separator: "/").last.map(String.init) ?? "HEAD"
  }

  public func pair(pairingURL: String) async {
    phase = .pairing
    statusText = "Pairing…"
    lastError = nil
    do {
      let target = try PairingTargetResolver.resolve(pairingURL: pairingURL)
      try await connect(target: target)
    } catch {
      fail(error)
    }
  }

  public func pair(host: String, code: String) async {
    phase = .pairing
    statusText = "Pairing…"
    lastError = nil
    do {
      let target = try PairingTargetResolver.resolve(host: host, pairingCode: code)
      try await connect(target: target)
    } catch {
      fail(error)
    }
  }

  public func reconnect() async {
    if activeConnectionMethod == "relay", let env = activeRelayEnvironment {
      await connectRelay(env)
      return
    }
    guard let httpBaseURL, let wsBaseURL, let descriptor else { return }
    phase = .connecting
    do {
      try await openSocket(httpBaseURL: httpBaseURL, wsBaseURL: wsBaseURL, descriptor: descriptor)
    } catch {
      fail(error)
      scheduleReconnect()
    }
  }

  public func openThread(_ threadId: String) async {
    let changingThread = selectedThreadId != threadId
    if let oldThreadId = selectedThreadId {
      setDraft(draft, for: oldThreadId)
      if let current = projection {
        cacheProjection(current, for: oldThreadId)
      }
    }
    if sideChatThreadId != nil, changingThread {
      Task { await closeSideChat(deleteIfUnused: true) }
    }
    selectedThreadId = threadId
    selectedProjectId = selectedThread?.projectId ?? selectedProjectId
    draft = drafts[threadId] ?? ""
    filePreview = nil
    if changingThread {
      // Serve cached transcript immediately (0ms switch) while live refresh runs in background.
      projection = projectionCache[threadId]
      pendingRequestDetailsByRequestId.removeAll()
      diffPreview = .empty
      diffError = nil
    }
    composingNewThread = false
    UserDefaults.standard.set(threadId, forKey: Self.lastThreadKey)
    await loadThread(threadId, subscribe: true)
    Task { await refreshGit() }
  }

  private func cacheProjection(_ value: ThreadProjection, for threadId: String) {
    projectionCache[threadId] = value
    projectionCacheOrder.removeAll { $0 == threadId }
    projectionCacheOrder.append(threadId)
    while projectionCacheOrder.count > Self.maxCachedProjections {
      let oldest = projectionCacheOrder.removeFirst()
      projectionCache.removeValue(forKey: oldest)
    }
  }

  public func closeThread() async {
    if let threadRequestId {
      await rpc.interrupt(threadRequestId)
    }
    threadTask?.cancel()
    threadRequestId = nil
    if let oldThreadId = selectedThreadId {
      setDraft(draft, for: oldThreadId)
    }
    selectedThreadId = nil
    projection = nil
    pendingRequestDetailsByRequestId.removeAll()
    composingNewThread = true
    await closeSideChat(deleteIfUnused: true)
  }

  public func dismissWelcome() {
    showWelcome = false
    UserDefaults.standard.set(true, forKey: "microcode.welcomeDismissed")
  }

  public func startNewThread(projectId: String? = nil) async {
    if let oldThreadId = selectedThreadId {
      setDraft(draft, for: oldThreadId)
    }
    selectedProjectId = projectId ?? selectedProjectId ?? shell.projects.first?.id
    selectedThreadId = nil
    projection = nil
    pendingRequestDetailsByRequestId.removeAll()
    draft = ""
    composingNewThread = true
    await closeSideChat(deleteIfUnused: true)
  }

  public func restoreIfPossible() async {
    if lastRelayEnvironmentId != nil {
      await restoreConnectAndEnvironments()
      if phase == .live || phase == .connecting {
        return
      }
    }
    await restoreSavedSession()
    if phase != .live && phase != .connecting && lastRelayEnvironmentId == nil {
      await restoreConnectAndEnvironments()
    }
  }

  public func restoreConnectAndEnvironments() async {
    await clerkAuth.restoreSession()
    guard clerkAuth.isSignedIn else { return }
    await refreshCloudEnvironments()
    guard phase != .live, phase != .connecting, activeConnectionMethod != "direct" || httpBaseURL == nil else {
      return
    }
    if let targetId = lastRelayEnvironmentId,
      let match = cloudEnvironments.first(where: { $0.id == targetId })
    {
      await connectRelay(match)
    }
  }

  public func refreshCloudEnvironments() async {
    guard clerkAuth.isSignedIn else {
      cloudEnvironments = []
      hostRequests = []
      cloudError = nil
      return
    }
    guard let account = clerkAuth.account else {
      cloudError = "Sign in to Microcode Connect to view cloud environments."
      return
    }
    cloudLoading = true
    cloudError = nil
    defer { cloudLoading = false }
    do {
      let jwt = try await clerkAuth.mintTemplateJWT()
      let envs = try await relayClient.listEnvironments(clerkJWT: jwt)
      let client = relayClient
      let accountId = account.userId
      let checked = await withTaskGroup(of: (Int, RelayEnvironment).self, returning: [RelayEnvironment].self) { group in
        for (index, env) in envs.enumerated() {
          group.addTask {
            let updated = await client.checkStatus(environment: env, accountId: accountId, clerkJWT: jwt)
            return (index, updated)
          }
        }
        var results = envs
        for await (index, updated) in group {
          results[index] = updated
        }
        return results
      }
      cloudEnvironments = checked
      if let activeId = activeRelayEnvironment?.id,
        let refreshed = checked.first(where: { $0.id == activeId })
      {
        activeRelayEnvironment = refreshed
      }
      do {
        hostRequests = try await relayClient.listHostRequests(clerkJWT: jwt)
      } catch {
        cloudError = error.localizedDescription
      }
    } catch {
      cloudError = error.localizedDescription
    }
  }

  public func connectRelay(_ env: RelayEnvironment) async {
    let attemptId = UUID()
    connectAttemptId = attemptId
    reconnectTask?.cancel()
    tokenRenewalTask?.cancel()
    phase = .connecting
    statusText = "Connecting to \(env.label)…"
    lastError = nil
    cloudError = nil
    guard let account = clerkAuth.account else {
      let error = MicrocodeError.auth("Sign in to Microcode Connect first.")
      cloudError = error.localizedDescription
      fail(error)
      return
    }
    do {
      let jwt = try await clerkAuth.mintTemplateJWT()
      guard connectAttemptId == attemptId else { return }
      let grant = try await relayClient.mintConnectGrant(
        environmentId: env.id,
        accountId: account.userId,
        clerkJWT: jwt
      )
      guard connectAttemptId == attemptId else { return }
      guard grant.environmentId == env.id else {
        throw MicrocodeError.auth("Relay returned a grant for a different environment.")
      }
      let fetched = try await http.fetchEnvironmentDescriptor(httpBaseURL: grant.endpoint.httpBaseURL)
      guard connectAttemptId == attemptId else { return }
      guard fetched.environmentId == env.id else {
        throw MicrocodeError.auth("Environment identity mismatch.")
      }
      guard fetched.protocolVersion == ProductIdentity.orchestrationProtocolVersion else {
        throw MicrocodeError.unsupported(
          "This client requires orchestration protocol \(ProductIdentity.orchestrationProtocolVersion)."
        )
      }
      let exchangeURL = grant.endpoint.httpBaseURL.appending(path: "oauth/token").absoluteString
      let exchangeProof = try DpopProof.create(method: "POST", url: exchangeURL, key: connectDpopKey)
      let session = try await http.exchangeToken(
        httpBaseURL: grant.endpoint.httpBaseURL,
        credential: grant.credential,
        dpopProof: exchangeProof,
        presentation: presentation,
        dpopKeyThumbprint: connectDpopKey.thumbprint
      )
      guard connectAttemptId == attemptId else { return }
      let ticket = try await http.mintRPCTicket(
        httpBaseURL: grant.endpoint.httpBaseURL,
        session: session,
        dpopKey: connectDpopKey
      )
      guard connectAttemptId == attemptId else { return }
      let upgradeProof = try DpopProof.create(
        method: "GET",
        url: SocketURLBuilder.upgradeHTU(wsBaseURL: grant.endpoint.wsBaseURL),
        accessToken: ticket,
        key: connectDpopKey
      )
      let socketURL = SocketURLBuilder.rpcURL(
        wsBaseURL: grant.endpoint.wsBaseURL,
        ticket: ticket,
        dpopProof: upgradeProof,
        presentation: presentation,
        directBearer: nil,
        connectionMethod: "relay"
      )
      let previousEnvId = descriptor?.environmentId ?? activeRelayEnvironment?.id
      if previousEnvId != env.id {
        resetEnvironmentWorkspaceState()
      }
      await rpc.setEventHandler { [weak self] event in
        Task { @MainActor in
          self?.handle(event)
        }
      }
      try await rpc.connect(url: socketURL, headers: [:])
      guard connectAttemptId == attemptId else { return }
      access = session
      dpopKey = connectDpopKey
      httpBaseURL = grant.endpoint.httpBaseURL
      wsBaseURL = grant.endpoint.wsBaseURL
      descriptor = EnvironmentDescriptor(
        environmentId: fetched.environmentId,
        label: fetched.label ?? env.label,
        serverVersion: "",
        orchestrationProtocolVersion: fetched.protocolVersion,
        alwaysOn: true,
        accessTokenRenewal: true,
        capabilities: [:]
      )
      activeRelayEnvironment = env
      activeConnectionMethod = "relay"
      lastRelayEnvironmentId = env.id
      try await activateLiveSocket(statusLabel: env.label)
      guard connectAttemptId == attemptId else { return }
      scheduleRelayTokenRenewal(for: env, expiresAt: session.expiresAt)
    } catch {
      guard connectAttemptId == attemptId else { return }
      cloudError = error.localizedDescription
      fail(error)
    }
  }

  public func approveHostRequest(_ req: RelayHostRequest) async {
    guard clerkAuth.isSignedIn else { return }
    cloudError = nil
    do {
      let jwt = try await clerkAuth.mintTemplateJWT()
      try await relayClient.approveHostRequest(
        requestId: req.id,
        hostKeyThumbprint: req.hostKeyThumbprint,
        clerkJWT: jwt
      )
      await refreshCloudEnvironments()
    } catch {
      cloudError = error.localizedDescription
      lastError = error.localizedDescription
    }
  }

  public func rejectHostRequest(_ req: RelayHostRequest) async {
    guard clerkAuth.isSignedIn else { return }
    cloudError = nil
    do {
      let jwt = try await clerkAuth.mintTemplateJWT()
      try await relayClient.rejectHostRequest(requestId: req.id, clerkJWT: jwt)
      await refreshCloudEnvironments()
    } catch {
      cloudError = error.localizedDescription
      lastError = error.localizedDescription
    }
  }

  public func unlinkRelayEnvironment(_ env: RelayEnvironment) async {
    guard clerkAuth.isSignedIn else { return }
    cloudError = nil
    do {
      let jwt = try await clerkAuth.mintTemplateJWT()
      try await relayClient.unlinkEnvironment(environmentId: env.id, clerkJWT: jwt)
      if activeRelayEnvironment?.id == env.id {
        await disconnectRelayState()
      }
      if lastRelayEnvironmentId == env.id {
        lastRelayEnvironmentId = nil
      }
      await refreshCloudEnvironments()
    } catch {
      cloudError = error.localizedDescription
      lastError = error.localizedDescription
    }
  }

  public func signOutConnect() async {
    await relayClient.clearTokenCache()
    await clerkAuth.signOut()
    cloudEnvironments = []
    hostRequests = []
    cloudError = nil
    if activeConnectionMethod == "relay" {
      await disconnectRelayState()
    }
    lastRelayEnvironmentId = nil
  }

  public func restoreSavedSession() async {
    let defaults = UserDefaults.standard
    guard let raw = defaults.string(forKey: Self.lastHTTPKey),
      let url = URL(string: raw),
      let environmentId = defaults.string(forKey: Self.lastEnvironmentKey)
    else { return }
    do {
      guard let stored = try store.load(environmentId: environmentId) else { return }
      let descriptor = try await http.fetchDescriptor(httpBaseURL: url)
      access = stored.0
      dpopKey = stored.1
      httpBaseURL = url
      let socketURL = Self.wsURL(from: url)
      wsBaseURL = socketURL
      self.descriptor = descriptor
      activeConnectionMethod = "direct"
      activeRelayEnvironment = nil
      try await openSocket(httpBaseURL: url, wsBaseURL: socketURL, descriptor: descriptor)
    } catch {
      lastError = error.localizedDescription
      phase = .idle
      statusText = error.localizedDescription
    }
  }

  private static let lastHTTPKey = "microcode.lastHttpBaseURL"
  private static let lastEnvironmentKey = "microcode.lastEnvironmentId"
  private static let lastRelayEnvironmentKey = "microcode.lastRelayEnvironmentId"
  private static let connectDeviceKeyAccount = "microcode.connect.deviceKey"
  private static let lastThreadKey = "microcode.lastThreadId"
  private static let draftsKey = "microcode.drafts"
  private static let diffIgnoreWhitespaceKey = "microcode.diffIgnoreWhitespace"
  private static let maxPersistedDrafts = 100
  private static let reconnectBackoffSeconds: [Int] = [1, 2, 4, 8, 15]

  private static func loadOrCreateConnectDpopKey(store: CredentialStore) -> DpopKey {
    do {
      if let existing = try store.load(environmentId: connectDeviceKeyAccount)?.1 {
        return existing
      }
    } catch {
      // Fall through to mint an ephemeral device key for this session.
    }
    let created = DpopKey()
    let placeholder = AccessSession(
      accessToken: "connect-device-key",
      tokenType: "DPoP",
      expiresAt: .distantFuture,
      dpopBound: true
    )
    do {
      try store.save(environmentId: connectDeviceKeyAccount, session: placeholder, key: created)
    } catch {
      // Keep the generated key in memory if Keychain persistence is unavailable.
    }
    return created
  }

  private static func loadPersistedDrafts() -> [String: String] {
    guard let raw = UserDefaults.standard.dictionary(forKey: draftsKey) as? [String: String] else {
      return [:]
    }
    return raw.filter { !$0.value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
  }

  private func setDraft(_ value: String, for threadId: String) {
    let isEmpty = value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    if isEmpty {
      guard drafts.removeValue(forKey: threadId) != nil else { return }
      draftOrder.removeAll { $0 == threadId }
    } else {
      if drafts[threadId] == value {
        if draftOrder.last != threadId {
          draftOrder.removeAll { $0 == threadId }
          draftOrder.append(threadId)
        }
        return
      }
      drafts[threadId] = value
      draftOrder.removeAll { $0 == threadId }
      draftOrder.append(threadId)
      while draftOrder.count > Self.maxPersistedDrafts {
        let evicted = draftOrder.removeFirst()
        drafts.removeValue(forKey: evicted)
      }
    }
    UserDefaults.standard.set(drafts, forKey: Self.draftsKey)
  }

  private func buildModelSelection(fallbackToDefault: Bool) -> [String: Any]? {
    let trimmedEffort = selectedEffort?.trimmingCharacters(in: .whitespacesAndNewlines)
    let hasEffort = trimmedEffort.map { !$0.isEmpty } ?? false
    if !fallbackToDefault && selectedProvider == nil && selectedModel == nil && !hasEffort {
      return nil
    }
    let provider = providers.first(where: \.ready) ?? providers.first
    let fallbackOption = selectedModelOption
    var selection: [String: Any] = [
      "instanceId": selectedProvider ?? fallbackOption?.providerId ?? provider?.id ?? "codex",
      "model": selectedModel ?? fallbackOption?.model ?? provider?.model ?? "gpt-5",
    ]
    if let effort = trimmedEffort, !effort.isEmpty {
      selection["options"] = [["id": "reasoningEffort", "value": effort]]
    }
    return selection
  }

  private static func wsURL(from http: URL) -> URL {
    var components = URLComponents(url: http, resolvingAgainstBaseURL: false) ?? URLComponents()
    components.scheme = http.scheme == "https" ? "wss" : "ws"
    return components.url ?? http
  }

  public func sendDraft() async {
    let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty else { return }
    do {
      let threadId: String
      if let selectedThreadId {
        threadId = selectedThreadId
      } else {
        threadId = try await createThread(titleSeed: text)
      }
      draft = ""
      setDraft("", for: threadId)
      composingNewThread = false
      var command: [String: Any] = [
        "type": "message.dispatch",
        "commandId": UUID().uuidString.lowercased(),
        "threadId": threadId,
        "messageId": UUID().uuidString.lowercased(),
        "text": text,
        "attachments": [Any](),
      ]
      if let modelSelection = buildModelSelection(fallbackToDefault: false) {
        command["modelSelection"] = modelSelection
      }
      try await dispatch(command)
      if projection?.threadId != threadId {
        await openThread(threadId)
      }
    } catch {
      draft = text
      fail(error)
    }
  }

  public func createThread(titleSeed: String) async throws -> String {
    guard let projectId = selectedProjectId ?? selectedThread?.projectId ?? shell.projects.first?.id else {
      throw MicrocodeError.decode("No project is available for a new thread.")
    }
    let threadId = UUID().uuidString.lowercased()
    let model = buildModelSelection(fallbackToDefault: true) ?? [
      "instanceId": "codex",
      "model": "gpt-5",
    ]
    let title = String(titleSeed.prefix(80))
    try await dispatch([
      "type": "thread.create",
      "commandId": UUID().uuidString.lowercased(),
      "threadId": threadId,
      "projectId": projectId,
      "title": title.isEmpty ? "New thread" : title,
      "modelSelection": model,
      "runtimeMode": runtimeMode.isEmpty ? "full-access" : runtimeMode,
      "interactionMode": interactionMode.isEmpty ? "default" : interactionMode,
      "branch": NSNull(),
      "worktreePath": NSNull(),
      "createdBy": "user",
      "creationSource": presentation.os == "ios" ? "mobile" : "web",
    ])
    selectedProjectId = projectId
    selectedThreadId = threadId
    return threadId
  }

  @discardableResult
  public func respondToRuntimeRequest(
    threadId: String? = nil,
    requestId: String,
    decision: String? = nil,
    feedback: String? = nil,
    answers: [String: AnySendable]? = nil
  ) async -> Bool {
    guard let targetThreadId = threadId ?? selectedThreadId else {
      lastError = "No thread is selected."
      return false
    }
    var command: [String: Any] = [
      "type": "runtime-request.respond",
      "commandId": UUID().uuidString.lowercased(),
      "threadId": targetThreadId,
      "requestId": requestId,
      "creationSource": presentation.os == "ios" ? "mobile" : "web",
    ]
    if let decision, !decision.isEmpty {
      command["decision"] = decision
    }
    if let feedback, !feedback.isEmpty {
      command["feedback"] = feedback
    }
    if let answers {
      command["answers"] = answers.mapValues(\.value)
    }
    do {
      try await dispatch(command)
      pendingRequestDetailsByRequestId.removeValue(forKey: requestId)
      if projection?.threadId == targetThreadId, projection?.pendingRequest?.id == requestId {
        projection?.pendingRequest = nil
      }
      if let index = shell.threads.firstIndex(where: { $0.id == targetThreadId }),
        shell.threads[index].pendingRuntimeRequest?.id == requestId
      {
        shell.threads[index].pendingRuntimeRequest = nil
      }
      return true
    } catch {
      fail(error)
      return false
    }
  }

  public func deleteThread(_ threadId: String) async {
    do {
      try await dispatch([
        "type": "thread.delete",
        "commandId": UUID().uuidString.lowercased(),
        "threadId": threadId,
      ])
      shell.threads.removeAll { $0.id == threadId }
      shell.archivedThreads.removeAll { $0.id == threadId }
      if selectedThreadId == threadId {
        draft = ""
        await closeThread()
      } else if sideChatThreadId == threadId {
        sideChatDraft = ""
        await closeSideChat(deleteIfUnused: false)
      }
      setDraft("", for: threadId)
    } catch {
      fail(error)
    }
  }

  public func renameThread(_ threadId: String, title: String) async {
    let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return }
    do {
      try await dispatch([
        "type": "thread.metadata.update",
        "commandId": UUID().uuidString.lowercased(),
        "threadId": threadId,
        "title": trimmed,
      ])
      if let index = shell.threads.firstIndex(where: { $0.id == threadId }) {
        shell.threads[index].title = trimmed
      }
      if let index = shell.archivedThreads.firstIndex(where: { $0.id == threadId }) {
        shell.archivedThreads[index].title = trimmed
      }
      if projection?.threadId == threadId {
        projection?.title = trimmed
      }
    } catch {
      fail(error)
    }
  }

  public func stopSelected() async {
    guard let threadId = selectedThreadId else { return }
    _ = try? await dispatch([
      "type": "thread.stop",
      "commandId": UUID().uuidString.lowercased(),
      "threadId": threadId,
    ])
  }

  public func pin(_ threadId: String, pinned: Bool) async {
    _ = try? await dispatch([
      "type": pinned ? "thread.pin" : "thread.unpin",
      "commandId": UUID().uuidString.lowercased(),
      "threadId": threadId,
    ])
  }

  public func archive(_ threadId: String) async {
    _ = try? await dispatch([
      "type": "thread.archive",
      "commandId": UUID().uuidString.lowercased(),
      "threadId": threadId,
    ])
  }

  public func unarchive(_ threadId: String) async {
    _ = try? await dispatch([
      "type": "thread.unarchive",
      "commandId": UUID().uuidString.lowercased(),
      "threadId": threadId,
    ])
  }

  public func snooze(_ threadId: String, until: Date) async {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime]
    _ = try? await dispatch([
      "type": "thread.snooze",
      "commandId": UUID().uuidString.lowercased(),
      "threadId": threadId,
      "snoozedUntil": formatter.string(from: until),
    ])
  }

  public func unsnooze(_ threadId: String) async {
    _ = try? await dispatch([
      "type": "thread.unsnooze",
      "commandId": UUID().uuidString.lowercased(),
      "threadId": threadId,
      "reason": "user",
    ])
  }

  public func workspaceCwd() -> String? {
    let path = selectedThread?.worktreePath
      ?? shell.projects.first(where: { $0.id == (selectedThread?.projectId ?? selectedProjectId) })?.workspaceRoot
    guard let path, !path.isEmpty else { return nil }
    return path
  }

  public func workspaceFolderName() -> String {
    guard let cwd = workspaceCwd() else { return "workspace" }
    let name = URL(fileURLWithPath: cwd).lastPathComponent
    return name.isEmpty ? "workspace" : name
  }

  public func loadFiles(directory: String = "") async {
    guard let cwd = workspaceCwd() else { return }
    filesDirectory = directory
    do {
      let entries = try await listFileEntries(cwd: cwd, directory: directory)
      fileChildren[directory] = entries
      files = entries
    } catch {
      lastError = error.localizedDescription
    }
  }

  public func loadFileChildren(directory: String) async {
    guard let cwd = workspaceCwd() else { return }
    do {
      fileChildren[directory] = try await listFileEntries(cwd: cwd, directory: directory)
    } catch {
      lastError = error.localizedDescription
    }
  }

  private func listFileEntries(cwd: String, directory: String) async throws -> [FileEntry] {
    let result = try await rpc.request(
      tag: "projects.listEntries",
      payload: AnySendable(FileDecoder.listEntriesPayload(cwd: cwd, directory: directory))
    ).value
    return FileDecoder.entries(from: result).filter { FileDecoder.isDirectChild($0.path, of: directory) }
  }

  public func searchFiles(_ query: String) async {
    guard let cwd = workspaceCwd() else { return }
    let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
    if needle.isEmpty {
      await loadFiles(directory: filesDirectory)
      return
    }
    do {
      let result = try await rpc.request(
        tag: "projects.searchEntries",
        payload: AnySendable(["cwd": cwd, "query": needle, "limit": 80])
      ).value
      files = FileDecoder.entries(from: result)
    } catch {
      lastError = error.localizedDescription
    }
  }

  public func clearFilePreview() {
    filePreview = nil
  }

  public func openFile(path: String) async {
    guard let cwd = workspaceCwd() else { return }
    let relative = FileDecoder.relativePath(path, cwd: cwd)
    do {
      let result = try await rpc.request(
        tag: "projects.readFile",
        payload: AnySendable(["cwd": cwd, "relativePath": relative])
      ).value
      let object = result as? [String: Any] ?? [:]
      filePreview = FilePreview(
        path: JSONDictionary.string(object, "relativePath") ?? relative,
        contents: JSONDictionary.string(object, "contents") ?? ""
      )
    } catch {
      lastError = error.localizedDescription
    }
  }

  public func loadPullRequests(query: String = "") async {
    do {
      var payload: [String: Any] = ["state": "open", "limit": 50]
      if !query.isEmpty { payload["query"] = query }
      if let projectId = selectedThread?.projectId ?? selectedProjectId {
        payload["projectId"] = projectId
      }
      let result = try await rpc.request(tag: "pullRequests.list", payload: AnySendable(payload)).value
      pullRequests = ListDecoder.pullRequests(from: result)
    } catch {
      lastError = error.localizedDescription
    }
  }

  public func loadIssues(query: String = "") async {
    do {
      var payload: [String: Any] = ["state": "open", "limit": 50]
      if !query.isEmpty { payload["query"] = query }
      if let projectId = selectedThread?.projectId ?? selectedProjectId {
        payload["projectId"] = projectId
      }
      let result = try await rpc.request(tag: "issues.list", payload: AnySendable(payload)).value
      issues = ListDecoder.issues(from: result)
    } catch {
      lastError = error.localizedDescription
    }
  }

  private func pullRequestRefPayload(_ row: PullRequestRow) -> [String: Any] {
    var payload: [String: Any] = [
      "projectId": row.projectId.isEmpty ? (selectedThread?.projectId ?? selectedProjectId ?? "") : row.projectId,
      "repository": row.repository,
      "number": row.number,
    ]
    if let host = row.host, !host.isEmpty { payload["host"] = host }
    return payload
  }

  public func fetchPullRequestDetail(_ row: PullRequestRow) async throws -> PullRequestDetailModel {
    let result = try await rpc.request(
      tag: "pullRequests.detail",
      payload: AnySendable(pullRequestRefPayload(row))
    ).value
    guard let detail = PullRequestDetailModel.decode(result) else {
      throw MicrocodeError.rpc("Could not decode pull request details.")
    }
    return detail
  }

  public func commentOnPullRequest(_ row: PullRequestRow, body: String) async throws {
    var payload = pullRequestRefPayload(row)
    payload["body"] = body
    _ = try await rpc.request(tag: "pullRequests.comment", payload: AnySendable(payload)).value
  }

  public func runPullRequestAction(
    _ row: PullRequestRow,
    action: String,
    mergeMethod: String? = nil,
    expectedHeadSha: String? = nil
  ) async throws {
    var payload = pullRequestRefPayload(row)
    payload["action"] = action
    if let mergeMethod { payload["mergeMethod"] = mergeMethod }
    if let expectedHeadSha { payload["expectedHeadSha"] = expectedHeadSha }
    _ = try await rpc.request(tag: "pullRequests.runAction", payload: AnySendable(payload)).value
    await loadPullRequests()
  }

  private func issueRefPayload(_ row: IssueRow) -> [String: Any] {
    var payload: [String: Any] = [
      "projectId": row.projectId.isEmpty ? (selectedThread?.projectId ?? selectedProjectId ?? "") : row.projectId,
      "tracker": row.tracker.isEmpty ? "github" : row.tracker,
      "scope": row.scope,
      "key": row.key.isEmpty ? (row.number > 0 ? "\(row.number)" : row.id) : row.key,
    ]
    if let host = row.host, !host.isEmpty { payload["host"] = host }
    return payload
  }

  public func fetchIssueDetail(_ row: IssueRow, refresh: Bool = false) async throws -> IssueDetailModel {
    var payload = issueRefPayload(row)
    if refresh { payload["refresh"] = true }
    let result = try await rpc.request(tag: "issues.detail", payload: AnySendable(payload)).value
    guard let detail = IssueDetailModel.decode(result) else {
      throw MicrocodeError.rpc("Could not decode issue details.")
    }
    return detail
  }

  public func commentOnIssue(_ row: IssueRow, body: String) async throws {
    var payload = issueRefPayload(row)
    payload["body"] = body
    _ = try await rpc.request(tag: "issues.comment", payload: AnySendable(payload)).value
  }

  public func setIssueState(_ row: IssueRow, state: String) async throws {
    var payload = issueRefPayload(row)
    payload["state"] = state
    _ = try await rpc.request(tag: "issues.setState", payload: AnySendable(payload)).value
    await loadIssues()
  }

  public func refreshGit() async {
    guard let cwd = workspaceCwd() else { return }
    if let inFlight = gitRefreshInFlight, inFlight.cwd == cwd {
      await inFlight.task.value
      return
    }
    let id = UUID()
    let task = Task { @MainActor [weak self] in
      guard let self else { return }
      defer {
        if self.gitRefreshInFlight?.id == id {
          self.gitRefreshInFlight = nil
        }
      }
      do {
        let result = try await self.rpc.request(tag: "vcs.refreshStatus", payload: AnySendable(["cwd": cwd])).value
        self.gitStatus = GitStatusSnapshot.decode(result)
        self.gitStatusText = String(describing: result)
        if let data = try? JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted]),
          let text = String(data: data, encoding: .utf8)
        {
          self.gitStatusText = text
        }
      } catch {
        self.lastError = error.localizedDescription
      }
    }
    gitRefreshInFlight = (cwd: cwd, id: id, task: task)
    await task.value
  }

  public func refreshDiff(refreshGit shouldRefreshGit: Bool = true) async {
    guard let cwd = workspaceCwd() else {
      diffPreview = .empty
      diffError = nil
      return
    }
    diffRefreshing = true
    diffError = nil
    defer { diffRefreshing = false }
    if shouldRefreshGit {
      await refreshGit()
    }
    do {
      var payload: [String: Any] = [
        "cwd": cwd,
        "ignoreWhitespace": diffIgnoreWhitespace,
        "sourceKind": diffScope == .workingTree ? "working-tree" : "branch-range",
      ]
      if diffScope == .branch {
        payload["baseRef"] = comparisonBaseRef
      }
      let result = try await rpc.request(tag: "review.getDiffPreview", payload: AnySendable(payload)).value
      let kind = diffScope == .workingTree ? "working-tree" : "branch-range"
      diffPreview = DiffDecoder.preview(from: result, preferredKind: kind)
      diffError = nil
    } catch {
      let message = error.localizedDescription
      diffError = message
      lastError = message
      diffPreview = .empty
    }
  }

  public func setDiffScope(_ scope: DiffScope) async {
    diffScope = scope
    await refreshDiff(refreshGit: false)
  }

  public func setDiffIgnoreWhitespace(_ ignore: Bool) async {
    diffIgnoreWhitespace = ignore
    UserDefaults.standard.set(ignore, forKey: Self.diffIgnoreWhitespaceKey)
    await refreshDiff(refreshGit: false)
  }

  public var sideChatHistory: [ThreadShell] {
    guard let parentId = selectedThreadId else { return [] }
    return SideChatCommands.all(in: shell.threads, parentThreadId: parentId)
  }

  public func openSideChat(id explicitId: String? = nil) async {
    guard let parentId = selectedThreadId, canOpenSideChat else { return }
    if let explicitId {
      sideChatThreadId = explicitId
      sideChatProjection = projectionCache[explicitId]
      sideChatDraft = drafts[explicitId] ?? ""
      await loadSideChat(explicitId)
      return
    }
    if let existing = SideChatCommands.existing(in: shell.threads, parentThreadId: parentId) {
      sideChatThreadId = existing.id
      sideChatProjection = projectionCache[existing.id]
      sideChatDraft = drafts[existing.id] ?? ""
      await loadSideChat(existing.id)
      return
    }
    await startNewSideChat()
  }

  public func startNewSideChat() async {
    guard let parentId = selectedThreadId, canOpenSideChat else { return }
    if let currentId = sideChatThreadId {
      setDraft(sideChatDraft, for: currentId)
    }
    let targetId = UUID().uuidString.lowercased()
    sideChatProjection = nil
    sideChatDraft = ""
    do {
      try await dispatch(
        SideChatCommands.forkPayload(
          commandId: UUID().uuidString.lowercased(),
          sourceThreadId: parentId,
          targetThreadId: targetId,
          creationSource: presentation.os == "ios" ? "mobile" : "web"
        )
      )
      sideChatThreadId = targetId
      await loadSideChat(targetId)
    } catch {
      lastError = error.localizedDescription
    }
  }

  public func sendSideChatDraft() async {
    let text = sideChatDraft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty, let threadId = sideChatThreadId else { return }
    sideChatDraft = ""
    setDraft("", for: threadId)
    do {
      try await dispatch([
        "type": "message.dispatch",
        "commandId": UUID().uuidString.lowercased(),
        "threadId": threadId,
        "messageId": UUID().uuidString.lowercased(),
        "text": text,
        "attachments": [Any](),
      ])
    } catch {
      sideChatDraft = text
      lastError = error.localizedDescription
    }
  }

  public func addSideChatToParentDraft() {
    guard canAddSideChatToChat, let threadId = sideChatThreadId else { return }
    let title = sideChatThread?.title ?? SideChatCommands.title
    draft = SideChatCommands.addToChatDraft(existing: draft, title: title, threadId: threadId)
  }

  public func closeSideChat(deleteIfUnused: Bool) async {
    if let threadId = sideChatThreadId {
      setDraft(sideChatDraft, for: threadId)
      if deleteIfUnused {
        _ = try? await dispatch(
          SideChatCommands.deletePayload(
            commandId: UUID().uuidString.lowercased(),
            threadId: threadId,
            onlyIfUnused: true
          )
        )
      }
    }
    if let sideChatRequestId {
      await rpc.interrupt(sideChatRequestId)
    }
    sideChatTask?.cancel()
    self.sideChatRequestId = nil
    sideChatThreadId = nil
    sideChatProjection = nil
    sideChatDraft = ""
  }

  public func deleteSideChat() async {
    guard let threadId = sideChatThreadId else { return }
    _ = try? await dispatch(
      SideChatCommands.deletePayload(
        commandId: UUID().uuidString.lowercased(),
        threadId: threadId,
        onlyIfUnused: false
      )
    )
    await closeSideChat(deleteIfUnused: false)
  }

  public func openTerminal() async {
    guard let threadId = selectedThreadId, let cwd = workspaceCwd() else { return }
    do {
      let terminalId = self.terminalId ?? UUID().uuidString.lowercased()
      self.terminalId = terminalId
      terminalThreadId = threadId
      _ = try await rpc.request(
        tag: "terminal.open",
        payload: AnySendable([
          "threadId": threadId,
          "terminalId": terminalId,
          "cwd": cwd,
          "cols": 80,
          "rows": 24,
        ])
      )
      let (_, stream) = try await rpc.subscribe(
        tag: "terminal.attach",
        payload: AnySendable([
          "threadId": threadId,
          "terminalId": terminalId,
          "cwd": cwd,
          "cols": 80,
          "rows": 24,
        ])
      )
      Task { [weak self] in
        for await values in stream {
          self?.appendTerminal(values.map(\.value))
        }
      }
    } catch {
      lastError = error.localizedDescription
    }
  }

  public func writeTerminal() async {
    let text = terminalDraft
    guard let threadId = terminalThreadId, let terminalId, !text.isEmpty else { return }
    terminalDraft = ""
    do {
      _ = try await rpc.request(
        tag: "terminal.write",
        payload: AnySendable([
          "threadId": threadId,
          "terminalId": terminalId,
          "data": text + "\n",
        ])
      )
    } catch {
      terminalDraft = text
      lastError = error.localizedDescription
    }
  }

  public func sendTerminalInterrupt() async {
    guard let threadId = terminalThreadId, let terminalId else { return }
    _ = try? await rpc.request(
      tag: "terminal.write",
      payload: AnySendable([
        "threadId": threadId,
        "terminalId": terminalId,
        "data": "\u{03}",
      ])
    )
  }

  public func clearTerminal() async {
    terminalOutput = ""
    guard let threadId = terminalThreadId, let terminalId else { return }
    _ = try? await rpc.request(
      tag: "terminal.clear",
      payload: AnySendable(["threadId": threadId, "terminalId": terminalId])
    )
  }

  public func resizeTerminal(cols: Int, rows: Int) async {
    guard let threadId = terminalThreadId, let terminalId, cols >= 20, rows >= 5 else { return }
    _ = try? await rpc.request(
      tag: "terminal.resize",
      payload: AnySendable([
        "threadId": threadId,
        "terminalId": terminalId,
        "cols": cols,
        "rows": rows,
      ])
    )
  }

  public func closeTerminal() async {
    let threadId = terminalThreadId
    let id = terminalId
    terminalOpen = false
    terminalOutput = ""
    terminalDraft = ""
    self.terminalId = nil
    self.terminalThreadId = nil
    guard let threadId else { return }
    var payload: [String: Any] = ["threadId": threadId]
    if let id { payload["terminalId"] = id }
    _ = try? await rpc.request(tag: "terminal.close", payload: AnySendable(payload))
  }

  public func gitPull() async throws {
    guard let cwd = workspaceCwd() else { throw MicrocodeError.rpc("No active workspace.") }
    _ = try await rpc.request(tag: "vcs.pull", payload: AnySendable(["cwd": cwd])).value
    await refreshDiff()
  }

  public func listBranches(query: String = "") async throws -> [String] {
    guard let cwd = workspaceCwd() else { return [] }
    var payload: [String: Any] = ["cwd": cwd, "refKind": "local", "limit": 100]
    if !query.isEmpty { payload["query"] = query }
    let result = try await rpc.request(tag: "vcs.listRefs", payload: AnySendable(payload)).value
    let dict = result as? [String: Any] ?? [:]
    let items = JSONDictionary.array(dict, "refs")
      ?? JSONDictionary.array(dict, "branches")
      ?? (result as? [Any] ?? [])
    return items.compactMap { item in
      if let s = item as? String { return s }
      if let d = item as? [String: Any] {
        return JSONDictionary.string(d, "name") ?? JSONDictionary.string(d, "refName")
      }
      return nil
    }
  }

  public func switchBranch(_ refName: String) async throws {
    guard let cwd = workspaceCwd() else { throw MicrocodeError.rpc("No active workspace.") }
    _ = try await rpc.request(
      tag: "vcs.switchRef",
      payload: AnySendable(["cwd": cwd, "refName": refName])
    ).value
    await refreshDiff()
  }

  public func createBranch(_ refName: String, switchTo: Bool = true) async throws {
    guard let cwd = workspaceCwd() else { throw MicrocodeError.rpc("No active workspace.") }
    _ = try await rpc.request(
      tag: "vcs.createRef",
      payload: AnySendable(["cwd": cwd, "refName": refName, "switchRef": switchTo])
    ).value
    await refreshDiff()
  }

  public func runGitStackedAction(
    _ action: String,
    commitMessage: String? = nil,
    featureBranch: Bool = false
  ) async throws {
    guard let cwd = workspaceCwd() else { throw MicrocodeError.rpc("No active workspace.") }
    var payload: [String: Any] = [
      "actionId": UUID().uuidString.lowercased(),
      "cwd": cwd,
      "action": action,
    ]
    if let msg = commitMessage?.trimmingCharacters(in: .whitespacesAndNewlines), !msg.isEmpty {
      payload["commitMessage"] = msg
    }
    if featureBranch { payload["featureBranch"] = true }
    if let threadId = selectedThreadId { payload["threadId"] = threadId }
    if let projectId = selectedThread?.projectId ?? selectedProjectId { payload["projectId"] = projectId }
    _ = try await rpc.request(tag: "git.runStackedAction", payload: AnySendable(payload)).value
    await refreshDiff()
  }

  private func appendTerminal(_ values: [Any]) {
    for value in values {
      guard let object = value as? [String: Any] else { continue }
      if let data = JSONDictionary.string(object, "data") {
        terminalOutput += data
      } else if let snapshot = JSONDictionary.dict(object, "snapshot"),
        let history = JSONDictionary.string(snapshot, "history")
      {
        terminalOutput = history
      }
    }
  }

  public func loadAgents() {
    guard let selectedThreadId else {
      agents = []
      return
    }
    let children = shell.threads.filter { $0.parentThreadId == selectedThreadId && !$0.sideChat }
    if children.isEmpty, let projected = projection?.subagents, !projected.isEmpty {
      agents = projected.filter { !$0.sideChat }
    } else {
      agents = children
    }
  }

  private func connect(target: PairingTarget) async throws {
    let attemptId = UUID()
    connectAttemptId = attemptId
    reconnectTask?.cancel()
    tokenRenewalTask?.cancel()
    let descriptor = try await http.fetchDescriptor(httpBaseURL: target.httpBaseURL)
    guard connectAttemptId == attemptId else { return }
    if descriptor.orchestrationProtocolVersion != ProductIdentity.orchestrationProtocolVersion {
      throw MicrocodeError.unsupported("This client requires orchestration protocol 2.")
    }
    let key = DpopKey()
    let proof: String?
    if descriptor.accessTokenRenewal {
      proof = try DpopProof.create(
        method: "POST",
        url: target.httpBaseURL.appending(path: "oauth/token").absoluteString,
        key: key
      )
    } else {
      proof = nil
    }
    let session = try await http.exchangeToken(
      httpBaseURL: target.httpBaseURL,
      credential: target.credential,
      dpopProof: proof,
      presentation: presentation,
      dpopKeyThumbprint: descriptor.accessTokenRenewal ? key.thumbprint : nil
    )
    guard connectAttemptId == attemptId else { return }
    let previousEnvId = self.descriptor?.environmentId ?? activeRelayEnvironment?.id
    if previousEnvId != descriptor.environmentId {
      resetEnvironmentWorkspaceState()
    }
    access = session
    dpopKey = session.dpopBound ? key : nil
    httpBaseURL = target.httpBaseURL
    wsBaseURL = target.wsBaseURL
    self.descriptor = descriptor
    activeConnectionMethod = "direct"
    activeRelayEnvironment = nil
    lastRelayEnvironmentId = nil
    try store.save(environmentId: descriptor.environmentId, session: session, key: dpopKey)
    UserDefaults.standard.set(target.httpBaseURL.absoluteString, forKey: Self.lastHTTPKey)
    UserDefaults.standard.set(descriptor.environmentId, forKey: Self.lastEnvironmentKey)
    try await openSocket(httpBaseURL: target.httpBaseURL, wsBaseURL: target.wsBaseURL, descriptor: descriptor)
  }

  private func openSocket(httpBaseURL: URL, wsBaseURL: URL, descriptor: EnvironmentDescriptor) async throws {
    guard let access else { throw MicrocodeError.auth("No session.") }
    phase = .connecting
    statusText = "Connecting…"
    var headers: [String: String] = [:]
    var ticket: String?
    var upgradeProof: String?
    if access.dpopBound, let dpopKey {
      ticket = try await http.mintRPCTicket(httpBaseURL: httpBaseURL, session: access, dpopKey: dpopKey)
      upgradeProof = try DpopProof.create(
        method: "GET",
        url: SocketURLBuilder.upgradeHTU(wsBaseURL: wsBaseURL),
        accessToken: ticket,
        key: dpopKey
      )
    } else {
      headers["Authorization"] = "Bearer \(access.accessToken)"
    }
    let url = SocketURLBuilder.rpcURL(
      wsBaseURL: wsBaseURL,
      ticket: ticket,
      dpopProof: upgradeProof,
      presentation: presentation,
      directBearer: access.dpopBound ? nil : access.accessToken
    )
    await rpc.setEventHandler { [weak self] event in
      Task { @MainActor in
        self?.handle(event)
      }
    }
    try await rpc.connect(url: url, headers: headers)
    try await activateLiveSocket(statusLabel: descriptor.label)
  }

  private func activateLiveSocket(statusLabel: String) async throws {
    try await subscribeServerConfig()
    try await subscribeShell()
    reconnectAttempt = 0
    phase = .live
    statusText = statusLabel
    if UserDefaults.standard.bool(forKey: "microcode.welcomeDismissed") == false {
      showWelcome = true
    }
    if let threadId = selectedThreadId {
      await loadThread(threadId, subscribe: true)
    }
    if let sideId = sideChatThreadId {
      await loadSideChat(sideId)
    }
  }

  private func disconnectRelayState() async {
    connectAttemptId = UUID()
    tokenRenewalTask?.cancel()
    tokenRenewalTask = nil
    reconnectTask?.cancel()
    reconnectTask = nil
    shellTask?.cancel()
    shellTask = nil
    threadTask?.cancel()
    threadTask = nil
    sideChatTask?.cancel()
    sideChatTask = nil
    configTask?.cancel()
    configTask = nil
    await rpc.close()
    access = nil
    httpBaseURL = nil
    wsBaseURL = nil
    descriptor = nil
    activeRelayEnvironment = nil
    activeConnectionMethod = "direct"
    resetEnvironmentWorkspaceState()
    phase = .idle
    statusText = "Not connected"
    lastError = nil
  }

  private func resetEnvironmentWorkspaceState() {
    shell = .empty
    selectedProjectId = nil
    selectedThreadId = nil
    projection = nil
    draft = ""
    pendingRequestDetailsByRequestId.removeAll()
    sideChatThreadId = nil
    sideChatProjection = nil
    sideChatDraft = ""
    files = []
    fileChildren = [:]
    filePreview = nil
    diffPreview = .empty
    diffError = nil
    gitStatus = .empty
    gitStatusText = ""
    providers = []
    serverModelOptions = []
    pullRequests = []
    issues = []
    agents = []
    terminalOutput = ""
    terminalId = nil
    terminalThreadId = nil
    shellRequestId = nil
    threadRequestId = nil
    sideChatRequestId = nil
    configRequestId = nil
  }

  private func scheduleRelayTokenRenewal(for env: RelayEnvironment, expiresAt: Date) {
    tokenRenewalTask?.cancel()
    let delay = max(5.0, expiresAt.timeIntervalSinceNow - 60.0)
    tokenRenewalTask = Task { @MainActor [weak self] in
      try? await Task.sleep(for: .seconds(delay))
      guard !Task.isCancelled else { return }
      await self?.renewRelaySession(for: env)
    }
  }

  private func renewRelaySession(for env: RelayEnvironment) async {
    guard activeConnectionMethod == "relay", activeRelayEnvironment?.id == env.id else { return }
    guard let account = clerkAuth.account else { return }
    do {
      let jwt = try await clerkAuth.mintTemplateJWT()
      let grant = try await relayClient.mintConnectGrant(
        environmentId: env.id,
        accountId: account.userId,
        clerkJWT: jwt
      )
      guard activeConnectionMethod == "relay", activeRelayEnvironment?.id == env.id else { return }
      guard grant.environmentId == env.id else {
        throw MicrocodeError.auth("Relay returned a grant for a different environment.")
      }
      if let currentWS = wsBaseURL, currentWS != grant.endpoint.wsBaseURL {
        await connectRelay(env)
        return
      }
      let exchangeURL = grant.endpoint.httpBaseURL.appending(path: "oauth/token").absoluteString
      let exchangeProof = try DpopProof.create(method: "POST", url: exchangeURL, key: connectDpopKey)
      let renewed = try await http.exchangeToken(
        httpBaseURL: grant.endpoint.httpBaseURL,
        credential: grant.credential,
        dpopProof: exchangeProof,
        presentation: presentation,
        dpopKeyThumbprint: connectDpopKey.thumbprint
      )
      guard activeConnectionMethod == "relay", activeRelayEnvironment?.id == env.id else { return }
      access = renewed
      httpBaseURL = grant.endpoint.httpBaseURL
      wsBaseURL = grant.endpoint.wsBaseURL
      scheduleRelayTokenRenewal(for: env, expiresAt: renewed.expiresAt)
    } catch {
      guard activeConnectionMethod == "relay", activeRelayEnvironment?.id == env.id else { return }
      if phase == .live {
        let retryAt = Date().addingTimeInterval(75.0)
        scheduleRelayTokenRenewal(for: env, expiresAt: retryAt)
      } else {
        cloudError = error.localizedDescription
        fail(error)
      }
    }
  }

  private func subscribeServerConfig() async throws {
    if let configRequestId {
      await rpc.interrupt(configRequestId)
    }
    let (id, stream) = try await rpc.subscribe(tag: "subscribeServerConfig", payload: AnySendable(["omitKeybindings": true]))
    configRequestId = id
    configTask?.cancel()
    configTask = Task { [weak self] in
      for await values in stream {
        self?.applyServerConfig(values.map(\.value))
      }
    }
  }

  private func applyServerConfig(_ values: [Any]) {
    for value in values {
      let decoded = ListDecoder.providers(from: value)
      if !decoded.isEmpty {
        providers = decoded
      } else if let object = value as? [String: Any] {
        if let container = object["config"] ?? object["snapshot"] ?? object["payload"] {
          let nested = ListDecoder.providers(from: container)
          if !nested.isEmpty { providers = nested }
        }
      }
      let models = Self.decodeModelOptions(from: value)
      if !models.isEmpty {
        serverModelOptions = models
      }
    }
  }

  private static func decodeModelOptions(from value: Any) -> [ComposerModelOption] {
    let rawProviders = extractProviderObjects(from: value)
    var seen: Set<String> = []
    var options: [ComposerModelOption] = []
    for row in rawProviders {
      let providerId = JSONDictionary.string(row, "instanceId")
        ?? JSONDictionary.string(row, "id")
        ?? JSONDictionary.string(row, "driver")
        ?? ""
      guard !providerId.isEmpty else { continue }
      let providerName = JSONDictionary.string(row, "displayName")
        ?? JSONDictionary.string(row, "name")
        ?? providerId
      let status = JSONDictionary.string(row, "status")
        ?? JSONDictionary.string(row, "availability")
        ?? ""
      let ready = status.isEmpty || ["ready", "available", "authenticated"].contains(status.lowercased())
      let rawModels = (JSONDictionary.array(row, "models") ?? []).compactMap { $0 as? [String: Any] }
      for model in rawModels {
        let slug = JSONDictionary.string(model, "slug")
          ?? JSONDictionary.string(model, "id")
          ?? ""
        guard !slug.isEmpty else { continue }
        let key = "\(providerId):\(slug)"
        guard seen.insert(key).inserted else { continue }
        let label = JSONDictionary.string(model, "shortName")
          ?? JSONDictionary.string(model, "name")
          ?? slug
        options.append(
          ComposerModelOption(
            providerId: providerId,
            providerName: providerName,
            model: slug,
            label: label,
            ready: ready,
            isDefault: JSONDictionary.bool(model, "isDefault") ?? false,
            effortOptions: decodeEffortOptions(from: model)
          )
        )
      }
    }
    return options
  }

  private static func extractProviderObjects(from value: Any) -> [[String: Any]] {
    if let array = value as? [Any] {
      return array.compactMap { $0 as? [String: Any] }
    }
    guard let object = value as? [String: Any] else { return [] }
    if let raw = JSONDictionary.array(object, "providers")
      ?? JSONDictionary.array(object, "providerInstances")
    {
      return raw.compactMap { $0 as? [String: Any] }
    }
    for key in ["config", "snapshot", "payload"] {
      if let nested = object[key] {
        let extracted = extractProviderObjects(from: nested)
        if !extracted.isEmpty { return extracted }
      }
    }
    return []
  }

  private static func decodeEffortOptions(from model: [String: Any]) -> [ComposerEffortOption] {
    guard let capabilities = JSONDictionary.dict(model, "capabilities"),
      let descriptors = JSONDictionary.array(capabilities, "optionDescriptors")
    else {
      return []
    }
    for entry in descriptors {
      guard let descriptor = entry as? [String: Any],
        JSONDictionary.string(descriptor, "type") == "select",
        JSONDictionary.string(descriptor, "id") == "reasoningEffort"
          || JSONDictionary.string(descriptor, "role") == "reasoning",
        let rawOptions = JSONDictionary.array(descriptor, "options")
      else {
        continue
      }
      return rawOptions.compactMap { option in
        guard let item = option as? [String: Any],
          let id = JSONDictionary.string(item, "id"),
          !id.isEmpty
        else {
          return nil
        }
        return ComposerEffortOption(
          id: id,
          label: JSONDictionary.string(item, "label") ?? id,
          isDefault: JSONDictionary.bool(item, "isDefault") ?? false
        )
      }
    }
    return []
  }

  private func subscribeShell() async throws {
    if let shellRequestId {
      await rpc.interrupt(shellRequestId)
    }
    let payload: [String: Any] = [
      "requestCompletionMarker": true,
      "acceptShellDeltas": true,
    ]
    let (id, stream) = try await rpc.subscribe(tag: "orchestration.subscribeShell", payload: AnySendable(payload))
    shellRequestId = id
    shellTask?.cancel()
    shellTask = Task { [weak self] in
      for await values in stream {
        self?.applyShell(values.map(\.value))
      }
    }
  }

  private func applyShell(_ values: [Any]) {
    for value in values {
      let expanded = CompactWire.expandShellStreamItem(value)
      guard let item = expanded as? [String: Any], let kind = JSONDictionary.string(item, "kind") else { continue }
      switch kind {
      case "snapshot":
        if let snapshot = item["snapshot"] {
          // Enrichment refreshes reuse kind snapshot with empty thread arrays.
          // Replacing the shell here would wipe the sidebar the way a full snapshot would not.
          if item["resolvedRepositoryIdentityRoots"] != nil {
            shell.applyProjectEnrichment(ShellDecoder.decodeSnapshot(snapshot).projects)
          } else {
            shell = ShellDecoder.decodeSnapshot(snapshot)
          }
        }
      case "thread.updated":
        if let thread = ShellDecoder.decodeThread(item["thread"] as Any) {
          upsert(thread)
        }
        if let sequence = JSONDictionary.int(item, "sequence") {
          shell.snapshotSequence = sequence
        }
      case "thread.patched":
        if let threadId = JSONDictionary.string(item, "threadId"),
          let patch = JSONDictionary.dict(item, "patch")
        {
          if let index = shell.threads.firstIndex(where: { $0.id == threadId }) {
            ThreadStreamReducer.applyThreadPatch(patch, to: &shell.threads[index])
          } else if let index = shell.archivedThreads.firstIndex(where: { $0.id == threadId }) {
            ThreadStreamReducer.applyThreadPatch(patch, to: &shell.archivedThreads[index])
          }
        }
        if let sequence = JSONDictionary.int(item, "sequence") {
          shell.snapshotSequence = sequence
        }
      case "thread.removed":
        if let threadId = JSONDictionary.string(item, "threadId") {
          shell.threads.removeAll { $0.id == threadId }
          shell.archivedThreads.removeAll { $0.id == threadId }
        }
      case "project.updated":
        if let project = ShellDecoder.decodeProjects([item["project"] as Any]).first {
          if let index = shell.projects.firstIndex(where: { $0.id == project.id }) {
            shell.projects[index] = project
          } else {
            shell.projects.append(project)
          }
        }
      case "cursor", "synchronized", "snapshot-required":
        if let sequence = JSONDictionary.int(item, "sequence") ?? JSONDictionary.int(item, "throughSequence") {
          shell.snapshotSequence = sequence
        }
      default:
        break
      }
    }
    loadAgents()
    Task { await restorePairedShell() }
  }

  private var restoringPairedShell = false
  private var reconnectTask: Task<Void, Never>?

  private func restorePairedShell() async {
    guard !restoringPairedShell else { return }
    restoringPairedShell = true
    defer { restoringPairedShell = false }
    if selectedProjectId == nil {
      selectedProjectId = shell.projects.first?.id
    }
    guard selectedThreadId == nil, !composingNewThread else { return }
    let saved = UserDefaults.standard.string(forKey: Self.lastThreadKey)
    if let saved, visibleThreads.contains(where: { $0.id == saved }) {
      await openThread(saved)
      return
    }
    if let first = visibleThreads.first {
      await openThread(first.id)
    }
  }

  private func upsert(_ thread: ThreadShell) {
    if let index = shell.threads.firstIndex(where: { $0.id == thread.id }) {
      shell.threads[index] = thread
    } else {
      shell.threads.append(thread)
    }
  }

  private func loadThread(_ threadId: String, subscribe: Bool) async {
    threadLoadToken += 1
    let token = threadLoadToken
    threadResyncTask?.cancel()
    if let oldRequestId = threadRequestId {
      self.threadRequestId = nil
      Task { await rpc.interrupt(oldRequestId) }
    }
    threadTask?.cancel()
    if let httpBaseURL, let access {
      do {
        let json = try await http.authorizedJSON(
          httpBaseURL: httpBaseURL,
          path: "api/orchestration/threads/\(threadId)/bounded",
          access: access,
          dpopKey: dpopKey
        ).value
        guard token == threadLoadToken, selectedThreadId == threadId else { return }
        let decoded = await Task.detached(priority: .userInitiated) {
          let expanded = CompactWire.expandThreadSnapshot(json) as? [String: Any] ?? [:]
          guard let projection = expanded["projection"] else { return nil as ThreadProjection? }
          return ThreadDecoder.decodeProjection(
            projection,
            snapshotSequence: JSONDictionary.int(expanded, "snapshotSequence") ?? 0
          )
        }.value
        guard token == threadLoadToken, selectedThreadId == threadId else { return }
        if let decoded {
          self.projection = decoded
          cacheProjection(decoded, for: threadId)
        }
      } catch {
        if token == threadLoadToken {
          lastError = error.localizedDescription
        }
      }
    }
    guard subscribe, token == threadLoadToken, selectedThreadId == threadId else { return }
    do {
      let payload: [String: Any] = [
        "threadId": threadId,
        "requestCompletionMarker": true,
        "acceptBoundedSnapshot": true,
        "acceptTextDeltas": true,
      ]
      let (id, stream) = try await rpc.subscribe(tag: "orchestration.subscribeThread", payload: AnySendable(payload))
      guard token == threadLoadToken, selectedThreadId == threadId else {
        Task { await rpc.interrupt(id) }
        return
      }
      threadRequestId = id
      threadTask = Task { [weak self] in
        for await values in stream {
          self?.applyThread(values.map(\.value), threadId: threadId)
        }
      }
    } catch {
      if token == threadLoadToken {
        lastError = error.localizedDescription
      }
    }
  }

  private func scheduleThreadResync(_ threadId: String) {
    guard selectedThreadId == threadId else { return }
    let elapsed = Date().timeIntervalSince(lastThreadResyncAt)
    guard threadResyncTask == nil, elapsed >= 1.2 else { return }
    lastThreadResyncAt = Date()
    threadResyncTask = Task { [weak self] in
      defer { self?.threadResyncTask = nil }
      guard let self, let httpBaseURL = self.httpBaseURL, let access = self.access else { return }
      do {
        let json = try await self.http.authorizedJSON(
          httpBaseURL: httpBaseURL,
          path: "api/orchestration/threads/\(threadId)/bounded",
          access: access,
          dpopKey: self.dpopKey
        ).value
        guard self.selectedThreadId == threadId else { return }
        let decoded = await Task.detached(priority: .userInitiated) {
          let expanded = CompactWire.expandThreadSnapshot(json) as? [String: Any] ?? [:]
          guard let projection = expanded["projection"] else { return nil as ThreadProjection? }
          return ThreadDecoder.decodeProjection(
            projection,
            snapshotSequence: JSONDictionary.int(expanded, "snapshotSequence") ?? 0
          )
        }.value
        if let decoded, self.selectedThreadId == threadId {
          self.projection = decoded
          self.cacheProjection(decoded, for: threadId)
        }
      } catch {
        // Retry automatically on next gap rather than surfacing noisy transient errors mid-stream.
      }
    }
  }

  private func scheduleSideChatResync(_ threadId: String) {
    guard sideChatThreadId == threadId else { return }
    let elapsed = Date().timeIntervalSince(lastSideChatResyncAt)
    guard sideChatResyncTask == nil, elapsed >= 1.2 else { return }
    lastSideChatResyncAt = Date()
    sideChatResyncTask = Task { [weak self] in
      defer { self?.sideChatResyncTask = nil }
      guard let self, let httpBaseURL = self.httpBaseURL, let access = self.access else { return }
      do {
        let json = try await self.http.authorizedJSON(
          httpBaseURL: httpBaseURL,
          path: "api/orchestration/threads/\(threadId)/bounded",
          access: access,
          dpopKey: self.dpopKey
        ).value
        guard self.sideChatThreadId == threadId else { return }
        let decoded = await Task.detached(priority: .userInitiated) {
          let expanded = CompactWire.expandThreadSnapshot(json) as? [String: Any] ?? [:]
          guard let projection = expanded["projection"] else { return nil as ThreadProjection? }
          return ThreadDecoder.decodeProjection(
            projection,
            snapshotSequence: JSONDictionary.int(expanded, "snapshotSequence") ?? 0
          )
        }.value
        if let decoded, self.sideChatThreadId == threadId {
          self.sideChatProjection = decoded
          self.cacheProjection(decoded, for: threadId)
        }
      } catch {
        // Retry automatically on next gap.
      }
    }
  }

  private func applyThread(_ values: [Any], threadId: String) {
    guard selectedThreadId == threadId else { return }
    var next = self.projection
    var changed = false
    var sawSnapshot = false
    var needsResync = false
    for value in values {
      let expanded = CompactWire.expandThreadStreamItem(value)
      guard let item = expanded as? [String: Any], let kind = JSONDictionary.string(item, "kind") else { continue }
      if kind == "snapshot", let projection = item["projection"] {
        next = ThreadDecoder.decodeProjection(
          projection,
          snapshotSequence: JSONDictionary.int(item, "snapshotSequence") ?? 0
        )
        changed = true
        sawSnapshot = true
      } else if kind == "text-delta" {
        switch ThreadStreamReducer.applyTextDeltaDetailed(item, to: next) {
        case .applied(let updated):
          next = updated
          changed = true
        case .needsResync:
          needsResync = true
        case .ignored:
          break
        }
      } else if kind == "event", let event = JSONDictionary.dict(item, "event") {
        cachePendingRequestDetailIfNeeded(event)
        next = applyMessageEvent(event, to: next)
        changed = true
      }
    }
    if changed {
      self.projection = next
      if let next {
        cacheProjection(next, for: threadId)
      }
    }
    if sawSnapshot {
      loadAgents()
    }
    if needsResync {
      scheduleThreadResync(threadId)
    }
  }

  private func loadSideChat(_ threadId: String) async {
    sideChatResyncTask?.cancel()
    if let oldRequestId = sideChatRequestId {
      self.sideChatRequestId = nil
      Task { await rpc.interrupt(oldRequestId) }
    }
    sideChatTask?.cancel()
    if let httpBaseURL, let access {
      do {
        let json = try await http.authorizedJSON(
          httpBaseURL: httpBaseURL,
          path: "api/orchestration/threads/\(threadId)/bounded",
          access: access,
          dpopKey: dpopKey
        ).value
        guard sideChatThreadId == threadId else { return }
        let decoded = await Task.detached(priority: .userInitiated) {
          let expanded = CompactWire.expandThreadSnapshot(json) as? [String: Any] ?? [:]
          guard let projection = expanded["projection"] else { return nil as ThreadProjection? }
          return ThreadDecoder.decodeProjection(
            projection,
            snapshotSequence: JSONDictionary.int(expanded, "snapshotSequence") ?? 0
          )
        }.value
        if let decoded, sideChatThreadId == threadId {
          sideChatProjection = decoded
          cacheProjection(decoded, for: threadId)
        }
      } catch {
        lastError = error.localizedDescription
      }
    }
    guard sideChatThreadId == threadId else { return }
    do {
      let payload: [String: Any] = [
        "threadId": threadId,
        "requestCompletionMarker": true,
        "acceptBoundedSnapshot": true,
        "acceptTextDeltas": true,
      ]
      let (id, stream) = try await rpc.subscribe(tag: "orchestration.subscribeThread", payload: AnySendable(payload))
      guard sideChatThreadId == threadId else {
        Task { await rpc.interrupt(id) }
        return
      }
      sideChatRequestId = id
      sideChatTask = Task { [weak self] in
        for await values in stream {
          self?.applySideChat(values.map(\.value), threadId: threadId)
        }
      }
    } catch {
      lastError = error.localizedDescription
    }
  }

  private func applySideChat(_ values: [Any], threadId: String) {
    guard sideChatThreadId == threadId else { return }
    var next = sideChatProjection
    var changed = false
    var needsResync = false
    for value in values {
      let expanded = CompactWire.expandThreadStreamItem(value)
      guard let item = expanded as? [String: Any], let kind = JSONDictionary.string(item, "kind") else { continue }
      if kind == "snapshot", let projection = item["projection"] {
        next = ThreadDecoder.decodeProjection(
          projection,
          snapshotSequence: JSONDictionary.int(item, "snapshotSequence") ?? 0
        )
        changed = true
      } else if kind == "text-delta" {
        switch ThreadStreamReducer.applyTextDeltaDetailed(item, to: next) {
        case .applied(let updated):
          next = updated
          changed = true
        case .needsResync:
          needsResync = true
        case .ignored:
          break
        }
      } else if kind == "event", let event = JSONDictionary.dict(item, "event") {
        next = ThreadStreamReducer.applyEvent(event, to: next)
        changed = true
      }
    }
    if changed {
      sideChatProjection = next
      if let next {
        cacheProjection(next, for: threadId)
      }
    }
    if needsResync {
      scheduleSideChatResync(threadId)
    }
  }

  private func applyThreadEvent(_ event: [String: Any]) {
    cachePendingRequestDetailIfNeeded(event)
    projection = applyMessageEvent(event, to: projection)
  }

  private func cachePendingRequestDetailIfNeeded(_ event: [String: Any]) {
    let type = JSONDictionary.string(event, "type") ?? ""
    let payload = JSONDictionary.dict(event, "payload") ?? event
    if type == "turn-item.updated" {
      let item = JSONDictionary.dict(payload, "item") ?? payload
      if let itemType = JSONDictionary.string(item, "type"),
        itemType == "approval_request" || itemType == "user_input_request",
        let requestId = JSONDictionary.string(item, "requestId")
      {
        pendingRequestDetailsByRequestId[requestId] = item
      }
    } else if type == "runtime-request.updated",
      let id = JSONDictionary.string(payload, "id"),
      let status = JSONDictionary.string(payload, "status"),
      status != "pending"
    {
      pendingRequestDetailsByRequestId.removeValue(forKey: id)
    }
  }

  private func applyMessageEvent(_ event: [String: Any], to current: ThreadProjection?) -> ThreadProjection? {
    ThreadStreamReducer.applyEvent(
      event,
      to: current,
      pendingDetailsByRequestId: pendingRequestDetailsByRequestId
    )
  }

  @discardableResult
  private func dispatch(_ command: [String: Any]) async throws -> Any {
    try await rpc.request(tag: "orchestration.dispatchCommand", payload: AnySendable(command)).value
  }

  private func handle(_ event: RpcSession.Event) {
    switch event {
    case .connected:
      break
    case .disconnected(let reason):
      phase = .offline
      statusText = "Offline"
      lastError = reason
      scheduleReconnect()
    case .chunk, .exitSuccess, .exitFailure:
      break
    }
  }

  private func scheduleReconnect() {
    guard (activeConnectionMethod == "relay" && activeRelayEnvironment != nil)
      || (httpBaseURL != nil && descriptor != nil)
    else { return }
    reconnectTask?.cancel()
    let delay = Self.reconnectBackoffSeconds[min(reconnectAttempt, Self.reconnectBackoffSeconds.count - 1)]
    reconnectAttempt += 1
    reconnectTask = Task { [weak self] in
      try? await Task.sleep(for: .seconds(delay))
      guard !Task.isCancelled else { return }
      await self?.reconnect()
    }
  }

  private func fail(_ error: Error) {
    lastError = error.localizedDescription
    if phase != .live && phase != .offline {
      phase = .blocked
      statusText = error.localizedDescription
    }
  }
}

public struct FileEntry: Identifiable, Equatable, Sendable, Hashable {
  public var id: String { path }
  public var name: String
  public var path: String
  public var isDirectory: Bool

  public init(name: String, path: String, isDirectory: Bool = false) {
    self.name = name
    self.path = path
    self.isDirectory = isDirectory
  }
}

public struct FilePreview: Equatable, Sendable {
  public var path: String
  public var contents: String
}
