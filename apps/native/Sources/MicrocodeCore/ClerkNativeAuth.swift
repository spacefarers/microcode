import Foundation
import Observation
import Security

public struct ClerkAccount: Equatable, Sendable {
  public var userId: String
  public var sessionId: String
  public var email: String?
  public var fullName: String?
  public var imageURL: String?

  public init(
    userId: String,
    sessionId: String,
    email: String? = nil,
    fullName: String? = nil,
    imageURL: String? = nil
  ) {
    self.userId = userId
    self.sessionId = sessionId
    self.email = email
    self.fullName = fullName
    self.imageURL = imageURL
  }
}

public enum ClerkSignInStep: Equatable, Sendable {
  case idle
  case needsPassword(email: String)
  case needsEmailCode(email: String)
  case needsSecondFactor(strategy: String)
}

@MainActor
@Observable
public final class ClerkNativeAuth {
  public var account: ClerkAccount?
  public var step: ClerkSignInStep = .idle
  public var busy: Bool = false
  public var lastError: String?
  public var isSignedIn: Bool { account != nil }

  private let frontendAPI: URL?
  private let jwtTemplate: String
  private let session: URLSession
  private let keychainService = "com.spacefarers.microcode.clerk"
  private let keychainAccount = "client-jwt"
  private var clientJWT: String?
  private var pendingSignInId: String?
  private var pendingSignUpId: String?
  private var cachedTemplateJWT: (sessionId: String, token: String, expiresAt: Date)?

  public init(
    frontendAPI: URL? = ProductIdentity.clerkFrontendAPI(),
    jwtTemplate: String = ProductIdentity.defaultClerkJWTTemplate
  ) {
    self.frontendAPI = frontendAPI
    self.jwtTemplate = jwtTemplate
    let configuration = URLSessionConfiguration.ephemeral
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    configuration.urlCache = nil
    self.session = URLSession(configuration: configuration)
    self.clientJWT = Self.loadKeychainJWT(service: keychainService, account: keychainAccount)
  }

  public func restoreSession() async {
    guard clientJWT != nil else { return }
    busy = true
    defer { busy = false }
    lastError = nil
    do {
      let (data, http) = try await send(method: "GET", path: "v1/client")
      if http.statusCode == 401 {
        clearLocalSession()
        return
      }
      guard (200..<300).contains(http.statusCode) else {
        lastError = Self.friendlyErrorMessage(status: http.statusCode, data: data)
        return
      }
      let root = try JSONDictionary.object(from: data)
      let client = Self.extractClient(from: root)
      let restored = Self.parseAccount(from: client)
      account = restored
      if restored != nil {
        step = .idle
      } else {
        cachedTemplateJWT = nil
      }
    } catch {
      lastError = error.localizedDescription
    }
  }

  public func signInWithPassword(email: String, password: String) async throws {
    let trimmedEmail = email.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmedEmail.isEmpty else {
      let error = MicrocodeError.auth("Enter your email address.")
      lastError = error.localizedDescription
      throw error
    }
    guard !password.isEmpty else {
      let error = MicrocodeError.auth("Enter your password.")
      lastError = error.localizedDescription
      throw error
    }
    busy = true
    defer { busy = false }
    lastError = nil
    do {
      let root = try await performJSON(
        method: "POST",
        path: "v1/client/sign_ins",
        form: [
          "identifier": trimmedEmail,
          "strategy": "password",
          "password": password,
        ]
      )
      guard let signIn = Self.extractSignIn(from: root) else {
        throw MicrocodeError.auth("Sign-in returned an unexpected response.")
      }
      pendingSignInId = JSONDictionary.string(signIn, "id")
      let status = JSONDictionary.string(signIn, "status") ?? ""
      if status == "complete" {
        try await refreshClientAndRequireAccount()
        step = .idle
        pendingSignInId = nil
      } else if status == "needs_second_factor" {
        step = .needsSecondFactor(strategy: Self.firstSecondFactorStrategy(in: signIn))
      } else {
        throw MicrocodeError.auth("Sign-in could not be completed. Check your email and password.")
      }
    } catch {
      lastError = error.localizedDescription
      throw error
    }
  }

  public func startEmailCode(email: String) async throws {
    let trimmedEmail = email.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmedEmail.isEmpty else {
      let error = MicrocodeError.auth("Enter your email address.")
      lastError = error.localizedDescription
      throw error
    }
    busy = true
    defer { busy = false }
    lastError = nil
    do {
      let root = try await performJSON(
        method: "POST",
        path: "v1/client/sign_ins",
        form: ["identifier": trimmedEmail]
      )
      guard let signIn = Self.extractSignIn(from: root),
        let signInId = JSONDictionary.string(signIn, "id"),
        !signInId.isEmpty
      else {
        throw MicrocodeError.auth("Could not start email code sign-in.")
      }
      pendingSignInId = signInId
      let factors = (JSONDictionary.array(signIn, "supported_first_factors") ?? [])
        .compactMap { $0 as? [String: Any] }
      guard let emailFactor = factors.first(where: { JSONDictionary.string($0, "strategy") == "email_code" }),
        let emailAddressId = JSONDictionary.string(emailFactor, "email_address_id"),
        !emailAddressId.isEmpty
      else {
        throw MicrocodeError.auth("Email code sign-in is not available for this account.")
      }
      let escapedId = Self.escapePathSegment(signInId)
      _ = try await performJSON(
        method: "POST",
        path: "v1/client/sign_ins/\(escapedId)/prepare_first_factor",
        form: [
          "strategy": "email_code",
          "email_address_id": emailAddressId,
        ]
      )
      step = .needsEmailCode(email: trimmedEmail)
    } catch {
      lastError = error.localizedDescription
      throw error
    }
  }

  public func verifyEmailCode(_ code: String) async throws {
    let trimmedCode = code.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let signInId = pendingSignInId, !signInId.isEmpty else {
      let error = MicrocodeError.auth("Start email code sign-in first.")
      lastError = error.localizedDescription
      throw error
    }
    guard !trimmedCode.isEmpty else {
      let error = MicrocodeError.auth("Enter the verification code from your email.")
      lastError = error.localizedDescription
      throw error
    }
    busy = true
    defer { busy = false }
    lastError = nil
    do {
      let escapedId = Self.escapePathSegment(signInId)
      let root = try await performJSON(
        method: "POST",
        path: "v1/client/sign_ins/\(escapedId)/attempt_first_factor",
        form: [
          "strategy": "email_code",
          "code": trimmedCode,
        ]
      )
      guard let signIn = Self.extractSignIn(from: root) else {
        throw MicrocodeError.auth("Verification returned an unexpected response.")
      }
      let status = JSONDictionary.string(signIn, "status") ?? ""
      if status == "complete" {
        try await refreshClientAndRequireAccount()
        step = .idle
        pendingSignInId = nil
      } else if status == "needs_second_factor" {
        step = .needsSecondFactor(strategy: Self.firstSecondFactorStrategy(in: signIn))
      } else {
        throw MicrocodeError.auth("That verification code didn't work. Check it and try again.")
      }
    } catch {
      lastError = error.localizedDescription
      throw error
    }
  }

  public struct OAuthCallbackParams: Equatable, Sendable {
    public var rotatingTokenNonce: String?
    public var createdSessionId: String?
    public var error: String?
    public var errorDescription: String?

    public init(
      rotatingTokenNonce: String? = nil,
      createdSessionId: String? = nil,
      error: String? = nil,
      errorDescription: String? = nil
    ) {
      self.rotatingTokenNonce = rotatingTokenNonce
      self.createdSessionId = createdSessionId
      self.error = error
      self.errorDescription = errorDescription
    }
  }

  nonisolated public static func parseOAuthCallbackParams(from callbackURL: URL) -> OAuthCallbackParams {
    // Strip stray fragment (real iOS redirect quirk) before parsing query params.
    let raw = callbackURL.absoluteString
    let withoutFragment = raw.split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? raw
    guard let components = URLComponents(string: withoutFragment),
      let items = components.queryItems
    else {
      return OAuthCallbackParams()
    }
    func cleaned(_ name: String) -> String? {
      guard var value = items.first(where: { $0.name == name })?.value else { return nil }
      if let hashIdx = value.firstIndex(of: "#") {
        value = String(value[..<hashIdx])
      }
      let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
      return trimmed.isEmpty ? nil : trimmed
    }
    return OAuthCallbackParams(
      rotatingTokenNonce: cleaned("rotating_token_nonce"),
      createdSessionId: cleaned("created_session_id") ?? cleaned("__clerk_created_session"),
      error: cleaned("error"),
      errorDescription: cleaned("error_description")
    )
  }

  public func startGoogleOAuth(redirectURL: URL = ProductIdentity.oauthCallbackURL) async throws -> URL {
    busy = true
    defer { busy = false }
    lastError = nil
    pendingSignInId = nil
    pendingSignUpId = nil
    do {
      let fields = [
        "strategy": "oauth_google",
        "redirect_url": redirectURL.absoluteString,
        "action_complete_redirect_url": redirectURL.absoluteString,
      ]
      let root: [String: Any]
      do {
        root = try await performJSON(
          method: "POST",
          path: "v1/client/sign_ins",
          form: fields
        )
      } catch {
        // Recover from a stale client JWT reporting session_exists / already signed in.
        let lowered = error.localizedDescription.lowercased()
        if lowered.contains("already signed in") || lowered.contains("session_exists") {
          clearLocalSession()
          root = try await performJSON(
            method: "POST",
            path: "v1/client/sign_ins",
            form: fields
          )
        } else {
          throw error
        }
      }
      if let signIn = Self.extractSignIn(from: root) {
        pendingSignInId = JSONDictionary.string(signIn, "id")
        if let verification = JSONDictionary.dict(signIn, "first_factor_verification"),
          let urlString = JSONDictionary.string(verification, "external_verification_redirect_url"),
          let url = URL(string: urlString)
        {
          return url
        }
      }
      let signUpRoot = try await performJSON(
        method: "POST",
        path: "v1/client/sign_ups",
        form: fields
      )
      if let signUp = JSONDictionary.dict(signUpRoot, "response") {
        pendingSignUpId = JSONDictionary.string(signUp, "id")
        if let url = Self.extractOAuthRedirectURL(fromSignUp: signUp) {
          return url
        }
      }
      throw MicrocodeError.auth("Google sign-in did not return a redirect URL.")
    } catch {
      lastError = error.localizedDescription
      throw error
    }
  }

  public func completeOAuth(callbackURL: URL) async throws {
    busy = true
    defer { busy = false }
    lastError = nil
    do {
      let params = Self.parseOAuthCallbackParams(from: callbackURL)
      if let description = params.errorDescription {
        throw MicrocodeError.auth(description)
      }
      if params.error != nil {
        throw MicrocodeError.auth("Google sign-in was cancelled or failed.")
      }

      var client: [String: Any] = [:]
      var discoveredSessionId = params.createdSessionId
      let initialClientID = clientJWT.flatMap(Self.jwtClientID)
      var trace: [String] = []

      func absorb(_ root: [String: Any]) {
        let extracted = Self.extractClient(from: root)
        if JSONDictionary.array(extracted, "sessions") != nil
          || JSONDictionary.string(extracted, "last_active_session_id") != nil
          || JSONDictionary.dict(extracted, "sign_in") != nil
          || JSONDictionary.dict(extracted, "sign_up") != nil
        {
          client = extracted
        }
        if let response = JSONDictionary.dict(root, "response"),
          let sid = JSONDictionary.string(response, "created_session_id"), !sid.isEmpty
        {
          discoveredSessionId = sid
        }
        if let sid = JSONDictionary.dict(client, "sign_in").flatMap({ JSONDictionary.string($0, "created_session_id") }),
          !sid.isEmpty
        {
          discoveredSessionId = sid
        }
        if let sid = JSONDictionary.dict(client, "sign_up").flatMap({ JSONDictionary.string($0, "created_session_id") }),
          !sid.isEmpty
        {
          discoveredSessionId = sid
        }
        if let parsed = Self.parseAccount(from: client) {
          account = parsed
        }
      }

      func refreshClientGuarded(label: String, extraQuery: [URLQueryItem] = []) async -> Bool {
        guard let (data, http) = try? await send(
          method: "GET",
          path: "v1/client",
          queryItems: extraQuery,
          preserveClientID: initialClientID
        ) else {
          trace.append("\(label):net")
          return false
        }
        let ok = (200..<300).contains(http.statusCode)
        let rotated = Self.authorizationHeader(from: http) != nil
        guard ok, let root = try? JSONDictionary.object(from: data) else {
          let code = Self.clerkErrorCode(from: data) ?? "err"
          trace.append("\(label):\(http.statusCode)/\(code)")
          return false
        }
        absorb(root)
        let sCount = JSONDictionary.array(Self.extractClient(from: root), "sessions")?.count ?? 0
        let cid = JSONDictionary.string(Self.extractClient(from: root), "id")
        let same = (initialClientID == nil || cid == nil) ? "na" : (cid == initialClientID ? "same" : "diff")
        trace.append("\(label):\(http.statusCode)/s\(sCount)/\(same)/rot\(rotated ? "1" : "0")")
        return account != nil
      }

      // Redeem Clerk's single-use rotating_token_nonce against the originating sign_in / sign_up.
      // Because GET /v1/client/sign_ins/{id} returns `client: null` while rotating the Authorization
      // header, we MUST stop probing once a 2xx consumes the nonce and immediately GET /v1/client.
      if let nonce = params.rotatingTokenNonce {
        var probes: [(label: String, path: String)] = []
        if let signInId = pendingSignInId, !signInId.isEmpty {
          probes.append(("si", "v1/client/sign_ins/\(Self.escapePathSegment(signInId))"))
        }
        if let signUpId = pendingSignUpId, !signUpId.isEmpty {
          probes.append(("su", "v1/client/sign_ups/\(Self.escapePathSegment(signUpId))"))
        }

        var consumed = false
        for probe in probes {
          guard let (data, http) = try? await send(
            method: "GET",
            path: probe.path,
            queryItems: [URLQueryItem(name: "rotating_token_nonce", value: nonce)],
            preserveClientID: initialClientID
          ) else {
            trace.append("\(probe.label):net")
            continue
          }
          let rotated = Self.authorizationHeader(from: http) != nil
          if (200..<300).contains(http.statusCode),
            let root = try? JSONDictionary.object(from: data)
          {
            let hasClient = JSONDictionary.dict(root, "client") != nil
            absorb(root)
            trace.append("\(probe.label):\(http.statusCode)/c\(hasClient ? "1" : "0")/rot\(rotated ? "1" : "0")")
            consumed = true
            // Always fetch /v1/client immediately if sign_in/sign_up response omitted `client`.
            if account == nil {
              _ = await refreshClientGuarded(label: "cl1")
            }
            break
          } else {
            let code = Self.clerkErrorCode(from: data) ?? "err"
            trace.append("\(probe.label):\(http.statusCode)/\(code)/rot\(rotated ? "1" : "0")")
          }
        }

        if !consumed && account == nil {
          _ = await refreshClientGuarded(
            label: "cln",
            extraQuery: [URLQueryItem(name: "rotating_token_nonce", value: nonce)]
          )
        }
      }

      if account == nil {
        _ = await refreshClientGuarded(label: "cl")
      }

      if account == nil, let sid = discoveredSessionId, !sid.isEmpty {
        let escapedId = Self.escapePathSegment(sid)
        if let (data, http) = try? await send(
          method: "POST",
          path: "v1/client/sessions/\(escapedId)/touch",
          form: [:],
          preserveClientID: initialClientID
        ) {
          let code = (200..<300).contains(http.statusCode) ? "ok" : (Self.clerkErrorCode(from: data) ?? "err")
          trace.append("tch:\(http.statusCode)/\(code)")
          if (200..<300).contains(http.statusCode),
            let root = try? JSONDictionary.object(from: data)
          {
            absorb(root)
          }
        } else {
          trace.append("tch:net")
        }
        if account == nil {
          _ = await refreshClientGuarded(label: "clt")
        }
      }

      if account == nil {
        let signIn = JSONDictionary.dict(client, "sign_in")
        let firstFactorStatus = signIn
          .flatMap { JSONDictionary.dict($0, "first_factor_verification") }
          .flatMap { JSONDictionary.string($0, "status") }
        let signUp = JSONDictionary.dict(client, "sign_up")
        let externalStatus = signUp
          .flatMap { JSONDictionary.dict($0, "verifications") }
          .flatMap { JSONDictionary.dict($0, "external_account") }
          .flatMap { JSONDictionary.string($0, "status") }

        if firstFactorStatus == "transferable" {
          if let (data, http) = try? await send(
            method: "POST",
            path: "v1/client/sign_ups",
            form: ["transfer": "true"],
            preserveClientID: initialClientID
          ), (200..<300).contains(http.statusCode),
            let root = try? JSONDictionary.object(from: data)
          {
            absorb(root)
            trace.append("xfr-su:\(http.statusCode)")
          }
          if account == nil, let sid = discoveredSessionId, !sid.isEmpty {
            let escapedId = Self.escapePathSegment(sid)
            if let (data, http) = try? await send(
              method: "POST",
              path: "v1/client/sessions/\(escapedId)/touch",
              form: [:],
              preserveClientID: initialClientID
            ), (200..<300).contains(http.statusCode),
              let root = try? JSONDictionary.object(from: data)
            {
              absorb(root)
            }
          }
          if account == nil {
            _ = await refreshClientGuarded(label: "clx")
          }
        } else if externalStatus == "transferable" {
          if let (data, http) = try? await send(
            method: "POST",
            path: "v1/client/sign_ins",
            form: ["transfer": "true"],
            preserveClientID: initialClientID
          ), (200..<300).contains(http.statusCode),
            let root = try? JSONDictionary.object(from: data)
          {
            absorb(root)
            trace.append("xfr-si:\(http.statusCode)")
          }
          if account == nil, let sid = discoveredSessionId, !sid.isEmpty {
            let escapedId = Self.escapePathSegment(sid)
            if let (data, http) = try? await send(
              method: "POST",
              path: "v1/client/sessions/\(escapedId)/touch",
              form: [:],
              preserveClientID: initialClientID
            ), (200..<300).contains(http.statusCode),
              let root = try? JSONDictionary.object(from: data)
            {
              absorb(root)
            }
          }
          if account == nil {
            _ = await refreshClientGuarded(label: "clx")
          }
        }
      }

      guard account != nil else {
        let signInStatus = JSONDictionary.dict(client, "sign_in")
          .flatMap { JSONDictionary.string($0, "status") } ?? "none"
        let firstFactorStatus = JSONDictionary.dict(client, "sign_in")
          .flatMap { JSONDictionary.dict($0, "first_factor_verification") }
          .flatMap { JSONDictionary.string($0, "status") } ?? "none"
        let sessionsCount = JSONDictionary.array(client, "sessions")?.count ?? 0
        let traceSummary = trace.joined(separator: ",")
        throw MicrocodeError.auth(
          "Sign-in did not complete (nonce: \(params.rotatingTokenNonce != nil ? "yes" : "no"), session: \(discoveredSessionId != nil ? "yes" : "no"), sessions: \(sessionsCount), signIn: \(signInStatus)/\(firstFactorStatus), trace: \(traceSummary)). Please try again."
        )
      }
      step = .idle
      pendingSignInId = nil
      pendingSignUpId = nil
    } catch {
      lastError = error.localizedDescription
      throw error
    }
  }

  public func mintTemplateJWT(forceRefresh: Bool = false) async throws -> String {
    guard let currentAccount = account else {
      throw MicrocodeError.auth("Sign in to Microcode Connect first.")
    }
    if !forceRefresh,
      let cached = cachedTemplateJWT,
      cached.sessionId == currentAccount.sessionId,
      cached.expiresAt.timeIntervalSinceNow > 30
    {
      return cached.token
    }
    let escapedSessionId = Self.escapePathSegment(currentAccount.sessionId)
    let escapedTemplate = Self.escapePathSegment(jwtTemplate)
    let root = try await performJSON(
      method: "POST",
      path: "v1/client/sessions/\(escapedSessionId)/tokens/\(escapedTemplate)",
      form: [:]
    )
    let jwt = JSONDictionary.string(root, "jwt")
      ?? JSONDictionary.dict(root, "response").flatMap { JSONDictionary.string($0, "jwt") }
    guard let jwt, !jwt.isEmpty else {
      throw MicrocodeError.auth("Could not mint a relay session token.")
    }
    let expiresAt = Self.jwtExpiration(jwt) ?? Date().addingTimeInterval(30)
    cachedTemplateJWT = (sessionId: currentAccount.sessionId, token: jwt, expiresAt: expiresAt)
    return jwt
  }

  public func signOut() async {
    busy = true
    defer { busy = false }
    if let sessionId = account?.sessionId {
      let escapedId = Self.escapePathSegment(sessionId)
      _ = try? await send(method: "POST", path: "v1/client/sessions/\(escapedId)/remove")
    }
    clearLocalSession()
    lastError = nil
  }

  private func clearLocalSession() {
    Self.deleteKeychainJWT(service: keychainService, account: keychainAccount)
    clientJWT = nil
    cachedTemplateJWT = nil
    pendingSignInId = nil
    pendingSignUpId = nil
    account = nil
    step = .idle
  }

  private func fetchClient() async throws -> [String: Any] {
    let root = try await performJSON(method: "GET", path: "v1/client")
    return Self.extractClient(from: root)
  }

  private func refreshClientAndRequireAccount() async throws {
    let client = try await fetchClient()
    guard let parsed = Self.parseAccount(from: client) else {
      throw MicrocodeError.auth("Signed in, but no active session was returned.")
    }
    account = parsed
    cachedTemplateJWT = nil
  }

  private func performJSON(
    method: String,
    path: String,
    form: [String: String]? = nil
  ) async throws -> [String: Any] {
    let (data, http) = try await send(method: method, path: path, form: form)
    guard (200..<300).contains(http.statusCode) else {
      if http.statusCode == 401 {
        clearLocalSession()
      }
      throw MicrocodeError.auth(Self.friendlyErrorMessage(status: http.statusCode, data: data))
    }
    return try JSONDictionary.object(from: data)
  }

  private func send(
    method: String,
    path: String,
    queryItems: [URLQueryItem] = [],
    form: [String: String]? = nil,
    preserveClientID: String? = nil
  ) async throws -> (Data, HTTPURLResponse) {
    let url = try clerkURL(path: path, extraQueryItems: queryItems)
    var request = URLRequest(url: url)
    request.httpMethod = method
    request.cachePolicy = .reloadIgnoringLocalCacheData
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    if let clientJWT, !clientJWT.isEmpty {
      request.setValue(clientJWT, forHTTPHeaderField: "Authorization")
    }
    if let form {
      request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
      request.httpBody = Self.formBody(form)
    }
    let (data, response) = try await session.data(for: request)
    guard let http = response as? HTTPURLResponse else {
      throw MicrocodeError.transport("Unexpected response from sign-in service.")
    }
    if let headerJWT = Self.authorizationHeader(from: http), !headerJWT.isEmpty {
      let shouldAdopt = Self.shouldAdoptReplacementJWT(
        replacementJWT: headerJWT,
        preserveClientID: preserveClientID,
        responseData: data
      )
      if shouldAdopt {
        clientJWT = headerJWT
        Self.saveKeychainJWT(headerJWT, service: keychainService, account: keychainAccount)
      }
    }
    return (data, http)
  }

  nonisolated public static func jwtClientID(_ jwt: String) -> String? {
    let parts = jwt.split(separator: ".")
    guard parts.count >= 2,
      let data = Base64URL.decode(String(parts[1])),
      let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
      let id = JSONDictionary.string(object, "id"),
      !id.isEmpty
    else { return nil }
    return id
  }

  nonisolated public static func shouldAdoptReplacementJWT(
    replacementJWT: String,
    preserveClientID: String?,
    responseData: Data
  ) -> Bool {
    guard let preserveClientID, !preserveClientID.isEmpty else { return true }
    if let newID = jwtClientID(replacementJWT), newID == preserveClientID {
      return true
    }
    if let root = try? JSONDictionary.object(from: responseData) {
      let client = extractClient(from: root)
      if let sessions = JSONDictionary.array(client, "sessions"), !sessions.isEmpty {
        return true
      }
    }
    return false
  }

  private static func clerkErrorCode(from data: Data) -> String? {
    guard let root = try? JSONDictionary.object(from: data),
      let errors = JSONDictionary.array(root, "errors"),
      let first = errors.first as? [String: Any]
    else { return nil }
    return JSONDictionary.string(first, "code")
  }

  private func clerkURL(path: String, extraQueryItems: [URLQueryItem] = []) throws -> URL {
    guard let frontendAPI else {
      throw MicrocodeError.auth("Clerk Frontend API URL is not configured.")
    }
    let trimmed = path.hasPrefix("/") ? String(path.dropFirst()) : path
    let base = frontendAPI.appending(path: trimmed)
    guard var components = URLComponents(url: base, resolvingAgainstBaseURL: false) else {
      throw MicrocodeError.auth("Clerk request URL is invalid.")
    }
    components.queryItems = extraQueryItems + [URLQueryItem(name: "_is_native", value: "true")]
    guard let url = components.url else {
      throw MicrocodeError.auth("Clerk request URL is invalid.")
    }
    return url
  }

  private static func authorizationHeader(from response: HTTPURLResponse) -> String? {
    for (key, value) in response.allHeaderFields {
      if let keyString = key as? String,
        keyString.caseInsensitiveCompare("authorization") == .orderedSame,
        let headerValue = value as? String
      {
        let trimmed = headerValue.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
      }
    }
    return nil
  }

  nonisolated private static func extractClient(from root: [String: Any]) -> [String: Any] {
    if let client = JSONDictionary.dict(root, "client") {
      return client
    }
    if let response = JSONDictionary.dict(root, "response"),
      JSONDictionary.array(response, "sessions") != nil
        || JSONDictionary.string(response, "last_active_session_id") != nil
    {
      return response
    }
    return root
  }

  private static func extractSignIn(from root: [String: Any]) -> [String: Any]? {
    if let response = JSONDictionary.dict(root, "response") {
      return response
    }
    if let client = JSONDictionary.dict(root, "client"),
      let signIn = JSONDictionary.dict(client, "sign_in")
    {
      return signIn
    }
    return JSONDictionary.dict(root, "sign_in")
  }

  private static func extractOAuthRedirectURL(fromSignUp signUp: [String: Any]) -> URL? {
    let verifications = JSONDictionary.dict(signUp, "verifications")
    let external = verifications.flatMap { JSONDictionary.dict($0, "external_account") }
      ?? JSONDictionary.dict(signUp, "external_account")
      ?? JSONDictionary.dict(signUp, "first_factor_verification")
    guard let urlString = external.flatMap({ JSONDictionary.string($0, "external_verification_redirect_url") }) else {
      return nil
    }
    return URL(string: urlString)
  }

  private static func firstSecondFactorStrategy(in signIn: [String: Any]) -> String {
    let factors = (JSONDictionary.array(signIn, "supported_second_factors") ?? [])
      .compactMap { $0 as? [String: Any] }
    return factors.compactMap { JSONDictionary.string($0, "strategy") }.first ?? "totp"
  }

  private static func parseAccount(from client: [String: Any]) -> ClerkAccount? {
    let sessions = (JSONDictionary.array(client, "sessions") ?? [])
      .compactMap { $0 as? [String: Any] }
    let lastActiveId = JSONDictionary.string(client, "last_active_session_id")
    let activeSession =
      lastActiveId.flatMap { id in
        sessions.first {
          JSONDictionary.string($0, "id") == id && JSONDictionary.string($0, "status") == "active"
        }
      }
      ?? sessions.first { JSONDictionary.string($0, "status") == "active" }
      ?? lastActiveId.flatMap { id in
        sessions.first { JSONDictionary.string($0, "id") == id }
      }
    guard let activeSession,
      let sessionId = JSONDictionary.string(activeSession, "id"),
      !sessionId.isEmpty
    else { return nil }

    let user = JSONDictionary.dict(activeSession, "user") ?? [:]
    guard let userId = JSONDictionary.string(user, "id") ?? JSONDictionary.string(activeSession, "user_id"),
      !userId.isEmpty
    else { return nil }

    let primaryEmailId = JSONDictionary.string(user, "primary_email_address_id")
    let emailEntries = (JSONDictionary.array(user, "email_addresses") ?? [])
      .compactMap { $0 as? [String: Any] }
    let emailEntry =
      primaryEmailId.flatMap { id in emailEntries.first { JSONDictionary.string($0, "id") == id } }
      ?? emailEntries.first
    let email = emailEntry.flatMap { JSONDictionary.string($0, "email_address") }

    let nameParts = [
      JSONDictionary.string(user, "first_name"),
      JSONDictionary.string(user, "last_name"),
    ]
    .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
    .filter { !$0.isEmpty }
    let fullName = nameParts.isEmpty ? JSONDictionary.string(user, "username") : nameParts.joined(separator: " ")

    let imageURL = JSONDictionary.string(user, "image_url")
      ?? JSONDictionary.string(user, "profile_image_url")

    return ClerkAccount(
      userId: userId,
      sessionId: sessionId,
      email: email,
      fullName: fullName,
      imageURL: imageURL
    )
  }

  private static func jwtExpiration(_ jwt: String) -> Date? {
    let parts = jwt.split(separator: ".")
    guard parts.count == 3,
      let payloadData = Base64URL.decode(String(parts[1])),
      let payload = try? JSONDictionary.object(from: payloadData)
    else { return nil }
    if let exp = payload["exp"] as? Double {
      return Date(timeIntervalSince1970: exp)
    }
    if let exp = payload["exp"] as? Int {
      return Date(timeIntervalSince1970: Double(exp))
    }
    return nil
  }

  private static func friendlyErrorMessage(status: Int, data: Data) -> String {
    if let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
      if let errors = JSONDictionary.array(object, "errors"),
        let first = errors.first as? [String: Any]
      {
        if let longMessage = nonEmptyCleanMessage(JSONDictionary.string(first, "long_message")) {
          return longMessage
        }
        if let shortMessage = nonEmptyCleanMessage(JSONDictionary.string(first, "message")) {
          return shortMessage
        }
      }
      if let message = nonEmptyCleanMessage(JSONDictionary.string(object, "message")) {
        return message
      }
    }
    if status == 401 {
      return "Your session expired. Sign in again."
    }
    if status == 429 {
      return "Too many attempts. Wait a moment and try again."
    }
    return "Sign-in request failed (HTTP \(status))."
  }

  private static func nonEmptyCleanMessage(_ raw: String?) -> String? {
    guard let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines),
      !trimmed.isEmpty,
      !trimmed.contains("{"),
      !trimmed.contains("}"),
      !trimmed.contains("\n")
    else { return nil }
    return trimmed
  }

  private static func escapePathSegment(_ value: String) -> String {
    var allowed = CharacterSet.alphanumerics
    allowed.insert(charactersIn: "-._~")
    return value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
  }

  private static func formBody(_ fields: [String: String]) -> Data {
    var allowed = CharacterSet.alphanumerics
    allowed.insert(charactersIn: "-._~")
    let encoded = fields.map { key, value in
      let escapedKey = key.addingPercentEncoding(withAllowedCharacters: allowed) ?? key
      let escapedValue = value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
      return "\(escapedKey)=\(escapedValue)"
    }.joined(separator: "&")
    return Data(encoded.utf8)
  }

  private static func loadKeychainJWT(service: String, account: String) -> String? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
      let data = item as? Data,
      let token = String(data: data, encoding: .utf8)?
        .trimmingCharacters(in: .whitespacesAndNewlines),
      !token.isEmpty
    else { return nil }
    return token
  }

  private static func saveKeychainJWT(_ jwt: String, service: String, account: String) {
    deleteKeychainJWT(service: service, account: account)
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecValueData as String: Data(jwt.utf8),
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ]
    let status = SecItemAdd(query as CFDictionary, nil)
    if status == errSecDuplicateItem {
      SecItemUpdate(
        [
          kSecClass as String: kSecClassGenericPassword,
          kSecAttrService as String: service,
          kSecAttrAccount as String: account,
        ] as CFDictionary,
        [kSecValueData as String: Data(jwt.utf8)] as CFDictionary
      )
    }
  }

  private static func deleteKeychainJWT(service: String, account: String) {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
    ]
    SecItemDelete(query as CFDictionary)
  }
}
