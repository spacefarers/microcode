import CryptoKit
import Foundation

public struct RelayEndpoint: Equatable, Sendable, Hashable {
  public var httpBaseURL: URL
  public var wsBaseURL: URL
  public var providerKind: String

  public init(httpBaseURL: URL, wsBaseURL: URL, providerKind: String) {
    self.httpBaseURL = httpBaseURL
    self.wsBaseURL = wsBaseURL
    self.providerKind = providerKind
  }

  static func decode(_ object: [String: Any]) throws -> RelayEndpoint {
    guard let httpString = JSONDictionary.string(object, "httpBaseUrl")
      ?? JSONDictionary.string(object, "httpBaseURL"),
      let httpURL = URL(string: httpString),
      let wsString = JSONDictionary.string(object, "wsBaseUrl")
        ?? JSONDictionary.string(object, "wsBaseURL"),
      let wsURL = URL(string: wsString)
    else {
      throw MicrocodeError.decode("Relay endpoint is missing valid URLs.")
    }
    let providerKind = JSONDictionary.string(object, "providerKind") ?? "t3_relay"
    return RelayEndpoint(httpBaseURL: httpURL, wsBaseURL: wsURL, providerKind: providerKind)
  }
}

public struct RelayEnvironment: Identifiable, Equatable, Sendable, Hashable {
  public var id: String
  public var label: String
  public var endpoint: RelayEndpoint
  public var linkedAt: String
  public var online: Bool?
  public var statusMessage: String?
  public var offlineReason: String?

  public init(
    id: String,
    label: String,
    endpoint: RelayEndpoint,
    linkedAt: String,
    online: Bool? = nil,
    statusMessage: String? = nil,
    offlineReason: String? = nil
  ) {
    self.id = id
    self.label = label
    self.endpoint = endpoint
    self.linkedAt = linkedAt
    self.online = online
    self.statusMessage = statusMessage
    self.offlineReason = offlineReason
  }
}

public struct RelayConnectGrant: Equatable, Sendable {
  public var environmentId: String
  public var endpoint: RelayEndpoint
  public var credential: String
  public var expiresAt: String

  public init(environmentId: String, endpoint: RelayEndpoint, credential: String, expiresAt: String) {
    self.environmentId = environmentId
    self.endpoint = endpoint
    self.credential = credential
    self.expiresAt = expiresAt
  }
}

public struct RelayHostRequest: Identifiable, Equatable, Sendable, Hashable {
  public var id: String
  public var status: String
  public var environmentId: String
  public var environmentPublicKey: String
  public var hostKeyThumbprint: String
  public var managedTunnelsEnabled: Bool
  public var hostName: String
  public var platform: String
  public var arch: String
  public var version: String
  public var locationLabel: String?
  public var createdAt: String
  public var expiresAt: String
  public var verificationCode: String?
  public var keyMatches: Bool

  public init(
    id: String,
    status: String,
    environmentId: String,
    environmentPublicKey: String,
    hostKeyThumbprint: String,
    managedTunnelsEnabled: Bool,
    hostName: String,
    platform: String,
    arch: String,
    version: String,
    locationLabel: String? = nil,
    createdAt: String,
    expiresAt: String,
    verificationCode: String? = nil,
    keyMatches: Bool
  ) {
    self.id = id
    self.status = status
    self.environmentId = environmentId
    self.environmentPublicKey = environmentPublicKey
    self.hostKeyThumbprint = hostKeyThumbprint
    self.managedTunnelsEnabled = managedTunnelsEnabled
    self.hostName = hostName
    self.platform = platform
    self.arch = arch
    self.version = version
    self.locationLabel = locationLabel
    self.createdAt = createdAt
    self.expiresAt = expiresAt
    self.verificationCode = verificationCode
    self.keyMatches = keyMatches
  }
}

public enum RelayVerification {
  private static let hostCodeAlphabet = Array("0123456789ABCDEFGHJKMNPQRSTVWXYZ")
  private static let base64URLAlphabet = Array(
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
  )
  // 31 unambiguous symbols (omits 0, 1, I, L, O); modulo by count avoids index 31 overflow.
  private static let deviceCodeAlphabet = Array("23456789ABCDEFGHJKMNPQRSTUVWXYZ")

  public static func hostRequestCode(requestId: String, hostKeyThumbprint: String) -> String {
    let input = "t3-host-request-code-v1:\(requestId):\(hostKeyThumbprint)"
    let digest = Array(SHA256.hash(data: Data(input.utf8)))
    var bits: UInt64 = 0
    for byte in digest.prefix(5) {
      bits = (bits << 8) | UInt64(byte)
    }
    var chars: [Character] = []
    chars.reserveCapacity(8)
    for shift in stride(from: 35, through: 0, by: -5) {
      let index = Int((bits >> UInt64(shift)) & 31)
      chars.append(hostCodeAlphabet[index])
    }
    return "\(String(chars.prefix(4)))-\(String(chars.suffix(4)))"
  }

  public static func connectDeviceCode(thumbprint: String) -> String {
    let chars = thumbprint.prefix(8).map { character -> Character in
      let position = base64URLAlphabet.firstIndex(of: character) ?? 0
      return deviceCodeAlphabet[(position % 32) % deviceCodeAlphabet.count]
    }
    let code = String(chars)
    guard code.count > 4 else { return code }
    return "\(code.prefix(4))-\(code.dropFirst(4))"
  }

  public static func spkiThumbprint(pem: String) -> String? {
    let body = pem
      .replacingOccurrences(of: "\\n", with: "\n")
      .replacingOccurrences(of: "-----BEGIN PUBLIC KEY-----", with: "")
      .replacingOccurrences(of: "-----END PUBLIC KEY-----", with: "")
      .components(separatedBy: .whitespacesAndNewlines)
      .joined()
    guard !body.isEmpty, let der = Data(base64Encoded: body) else { return nil }
    return Base64URL.encode(Data(SHA256.hash(data: der)))
  }

  public static func humanReadableError(status: Int, body: String) -> String {
    let trimmed = body.trimmingCharacters(in: .whitespacesAndNewlines)
    if let data = trimmed.data(using: .utf8),
      let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    {
      let tag = normalizedField(object, "_tag")
      let code = normalizedField(object, "code")
      let reason = normalizedField(object, "reason")
      let dpopReason = normalizedField(object, "dpopFailureReason")
      let offlineReason = normalizedField(object, "offlineReason")
      let tokens = [tag, code, reason, dpopReason, offlineReason].compactMap { $0 }

      if tokens.contains("tunnel_released") {
        return "Offline for a while, so its Microcode Connect tunnel was removed. Start Microcode on that computer to reconnect."
      }
      if tokens.contains("invalid_dpop") {
        if dpopReason == "time_window" {
          return "Relay rejected the DPoP proof. Check that automatic date and time is enabled on both devices, then try again."
        }
        return "Relay rejected the DPoP proof. Try again."
      }
      if tokens.contains("auth_invalid") || tokens.contains("relayauthinvaliderror") {
        if reason == "missing_bearer" || reason == "invalid_bearer" {
          return "Relay rejected the cloud session token. Sign in again."
        }
        if reason == "not_authorized" {
          return "Relay rejected the authenticated request."
        }
        return "Authentication failed. Sign in to Microcode Connect again."
      }
      if tokens.contains("environment_connect_not_authorized")
        || tokens.contains("relayenvironmentconnectnotauthorizederror")
      {
        switch reason {
        case "environment_link_not_found":
          return "Relay has no active link for this environment. Link it again on that machine."
        case "managed_endpoint_allocation_not_ready":
          return "The environment's Microcode Connect tunnel is still being set up."
        case "endpoint_provider_not_managed":
          return "This environment is not configured to accept Microcode Connect connections."
        default:
          return "Relay rejected the environment connection request."
        }
      }
      if tokens.contains("environment_endpoint_unavailable")
        || tokens.contains("relayenvironmentendpointunavailableerror")
      {
        if let reason, !reason.isEmpty {
          return "Relay could not reach the environment endpoint (\(reason))."
        }
        return "Relay could not reach the environment endpoint."
      }
      if tokens.contains("environment_endpoint_timed_out")
        || tokens.contains("relayenvironmentendpointtimedouterror")
      {
        return "Relay timed out while contacting the environment endpoint."
      }
      if tokens.contains("host_request_invalid") || tokens.contains("relayhostrequestinvaliderror") {
        if reason == "key_mismatch" {
          return "This machine's key changed. Refresh and compare the code again."
        }
        return "Relay rejected the machine request."
      }
      if tokens.contains("host_request_not_found")
        || tokens.contains("relayhostrequestnotfounderror")
      {
        return "This machine request no longer exists."
      }
      if tokens.contains("host_request_conflict")
        || tokens.contains("relayhostrequestconflicterror")
      {
        return "This machine request was already handled."
      }
      if tokens.contains("host_request_rate_limited")
        || tokens.contains("relayhostrequestratelimitederror")
      {
        return "Too many machines are waiting for this address."
      }
      if tokens.contains("environment_link_limit_exceeded")
        || tokens.contains("relayenvironmentlinklimitexceedederror")
      {
        return "This account has reached its maximum number of linked environments."
      }
      if tokens.contains("environment_link_failed")
        || tokens.contains("environment_link_unavailable")
        || tokens.contains("relayenvironmentlinkfailederror")
        || tokens.contains("relayenvironmentlinkunavailableerror")
      {
        return "Relay could not link or provision the environment endpoint."
      }
      if tokens.contains("relayinternalerror") || tokens.contains("internal_error") {
        return "Relay encountered an internal error. Try again shortly."
      }
      if let message = JSONDictionary.string(object, "message")?
        .trimmingCharacters(in: .whitespacesAndNewlines),
        !message.isEmpty,
        message.count <= 160,
        !message.contains("{"),
        !message.contains("}"),
        !message.contains("_tag"),
        !message.contains("traceId"),
        !message.contains("\n")
      {
        return message
      }
      return statusFallback(status)
    }
    return statusFallback(status)
  }

  private static func normalizedField(_ object: [String: Any], _ key: String) -> String? {
    guard let raw = JSONDictionary.string(object, key)?
      .trimmingCharacters(in: .whitespacesAndNewlines)
      .lowercased(),
      !raw.isEmpty
    else { return nil }
    return raw
  }

  private static func statusFallback(_ status: Int) -> String {
    switch status {
    case 401:
      return "Authentication failed. Sign in to Microcode Connect again."
    case 403:
      return "This account doesn't have permission for that request."
    case 404:
      return "That relay resource was not found."
    case 429:
      return "Too many requests. Wait a moment and try again."
    case 504:
      return "Relay timed out before finishing the request. Try again in a few minutes."
    default:
      return "Relay request failed (HTTP \(status))."
    }
  }
}

public actor RelayClient {
  private let relayURL: URL
  private let dpopKey: DpopKey
  private let clientId: String
  private let session: URLSession
  private var tokenCache: [String: (token: String, expiresAt: Date)] = [:]

  public init(
    relayURL: URL = ProductIdentity.defaultRelayURL,
    dpopKey: DpopKey,
    clientId: String = ProductIdentity.relayClientId
  ) {
    self.relayURL = relayURL
    self.dpopKey = dpopKey
    self.clientId = clientId
    let configuration = URLSessionConfiguration.ephemeral
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    configuration.urlCache = nil
    self.session = URLSession(configuration: configuration)
  }

  public func listEnvironments(clerkJWT: String) async throws -> [RelayEnvironment] {
    let data = try await bearerRequest(method: "GET", path: "v1/environments", clerkJWT: clerkJWT)
    let root = try JSONDictionary.object(from: data)
    let entries = (JSONDictionary.array(root, "environments") ?? [])
      .compactMap { $0 as? [String: Any] }
    return entries.compactMap { row in
      guard let environmentId = JSONDictionary.string(row, "environmentId"),
        let endpointObject = JSONDictionary.dict(row, "endpoint"),
        let endpoint = try? RelayEndpoint.decode(endpointObject)
      else { return nil }
      return RelayEnvironment(
        id: environmentId,
        label: JSONDictionary.string(row, "label") ?? environmentId,
        endpoint: endpoint,
        linkedAt: JSONDictionary.string(row, "linkedAt") ?? ""
      )
    }
  }

  public func checkStatus(
    environment: RelayEnvironment,
    accountId: String,
    clerkJWT: String
  ) async -> RelayEnvironment {
    var updated = environment
    do {
      let escapedId = Self.escapePathSegment(environment.id)
      let data = try await dpopRequest(
        method: "POST",
        path: "v1/environments/\(escapedId)/status",
        accountId: accountId,
        scopes: ["environment:status", "environment:connect"],
        clerkJWT: clerkJWT
      )
      let root = try JSONDictionary.object(from: data)
      guard JSONDictionary.string(root, "environmentId") == environment.id else {
        updated.online = false
        updated.statusMessage = "Relay returned a mismatched environment ID."
        return updated
      }
      if let endpointObject = JSONDictionary.dict(root, "endpoint"),
        let endpoint = try? RelayEndpoint.decode(endpointObject)
      {
        updated.endpoint = endpoint
      }
      let status = JSONDictionary.string(root, "status") ?? "offline"
      let offlineReason = JSONDictionary.string(root, "offlineReason")
      if status == "online" {
        updated.online = true
        updated.offlineReason = nil
        updated.statusMessage = nil
        if let descriptor = JSONDictionary.dict(root, "descriptor"),
          let descriptorLabel = JSONDictionary.string(descriptor, "label")?
            .trimmingCharacters(in: .whitespacesAndNewlines),
          !descriptorLabel.isEmpty
        {
          updated.label = descriptorLabel
        }
      } else {
        updated.online = false
        updated.offlineReason = offlineReason
        if offlineReason == "tunnel_released" {
          updated.statusMessage = RelayVerification.humanReadableError(
            status: 200,
            body: "{\"offlineReason\":\"tunnel_released\"}"
          )
        } else {
          updated.statusMessage = JSONDictionary.string(root, "error")
        }
      }
    } catch {
      updated.online = false
      updated.statusMessage = error.localizedDescription
    }
    return updated
  }

  public func mintConnectGrant(
    environmentId: String,
    accountId: String,
    clerkJWT: String
  ) async throws -> RelayConnectGrant {
    let escapedId = Self.escapePathSegment(environmentId)
    let body = try JSONDictionary.data(from: ["clientProofKeyThumbprint": dpopKey.thumbprint])
    let data = try await dpopRequest(
      method: "POST",
      path: "v1/environments/\(escapedId)/connect",
      accountId: accountId,
      scopes: ["environment:connect"],
      clerkJWT: clerkJWT,
      jsonBody: body
    )
    let root = try JSONDictionary.object(from: data)
    guard let returnedId = JSONDictionary.string(root, "environmentId"),
      returnedId == environmentId
    else {
      throw MicrocodeError.transport("Relay returned a grant for the wrong environment.")
    }
    guard let endpointObject = JSONDictionary.dict(root, "endpoint"),
      let credential = JSONDictionary.string(root, "credential"),
      let expiresAt = JSONDictionary.string(root, "expiresAt")
    else {
      throw MicrocodeError.decode("Relay connect grant is missing required fields.")
    }
    return RelayConnectGrant(
      environmentId: returnedId,
      endpoint: try RelayEndpoint.decode(endpointObject),
      credential: credential,
      expiresAt: expiresAt
    )
  }

  public func unlinkEnvironment(environmentId: String, clerkJWT: String) async throws {
    let escapedId = Self.escapePathSegment(environmentId)
    _ = try await bearerRequest(
      method: "DELETE",
      path: "v1/client/environment-links/\(escapedId)",
      clerkJWT: clerkJWT
    )
  }

  public func listHostRequests(clerkJWT: String) async throws -> [RelayHostRequest] {
    let data = try await bearerRequest(
      method: "GET",
      path: "v1/client/host-requests",
      clerkJWT: clerkJWT
    )
    let root = try JSONDictionary.object(from: data)
    let entries = (JSONDictionary.array(root, "requests") ?? [])
      .compactMap { $0 as? [String: Any] }
    return entries.compactMap { row in
      guard let requestId = JSONDictionary.string(row, "requestId"),
        let status = JSONDictionary.string(row, "status"),
        let environmentId = JSONDictionary.string(row, "environmentId"),
        let environmentPublicKey = JSONDictionary.string(row, "environmentPublicKey"),
        let hostKeyThumbprint = JSONDictionary.string(row, "hostKeyThumbprint")
      else { return nil }
      let reported = JSONDictionary.dict(row, "reported") ?? [:]
      let observed = JSONDictionary.dict(row, "observed")
      let locationLabel = observed.flatMap(Self.formatLocationLabel)
      let derivedThumbprint = RelayVerification.spkiThumbprint(pem: environmentPublicKey)
      let keyMatches = derivedThumbprint == hostKeyThumbprint
      let verificationCode = keyMatches
        ? RelayVerification.hostRequestCode(
          requestId: requestId,
          hostKeyThumbprint: hostKeyThumbprint
        )
        : nil
      return RelayHostRequest(
        id: requestId,
        status: status,
        environmentId: environmentId,
        environmentPublicKey: environmentPublicKey,
        hostKeyThumbprint: hostKeyThumbprint,
        managedTunnelsEnabled: JSONDictionary.bool(row, "managedTunnelsEnabled") ?? false,
        hostName: JSONDictionary.string(reported, "hostName") ?? "Unknown host",
        platform: JSONDictionary.string(reported, "platform") ?? "",
        arch: JSONDictionary.string(reported, "arch") ?? "",
        version: JSONDictionary.string(reported, "version") ?? "",
        locationLabel: locationLabel,
        createdAt: JSONDictionary.string(row, "createdAt") ?? "",
        expiresAt: JSONDictionary.string(row, "expiresAt") ?? "",
        verificationCode: verificationCode,
        keyMatches: keyMatches
      )
    }
  }

  public func approveHostRequest(
    requestId: String,
    hostKeyThumbprint: String,
    clerkJWT: String
  ) async throws {
    let escapedId = Self.escapePathSegment(requestId)
    let body = try JSONDictionary.data(from: ["hostKeyThumbprint": hostKeyThumbprint])
    _ = try await bearerRequest(
      method: "POST",
      path: "v1/client/host-requests/\(escapedId)/approve",
      clerkJWT: clerkJWT,
      jsonBody: body
    )
  }

  public func rejectHostRequest(requestId: String, clerkJWT: String) async throws {
    let escapedId = Self.escapePathSegment(requestId)
    _ = try await bearerRequest(
      method: "POST",
      path: "v1/client/host-requests/\(escapedId)/reject",
      clerkJWT: clerkJWT
    )
  }

  public func clearTokenCache() {
    tokenCache.removeAll()
  }

  private func bearerRequest(
    method: String,
    path: String,
    clerkJWT: String,
    jsonBody: Data? = nil
  ) async throws -> Data {
    let url = relayURL.appending(path: path)
    var request = URLRequest(url: url)
    request.httpMethod = method
    request.cachePolicy = .reloadIgnoringLocalCacheData
    request.setValue("Bearer \(clerkJWT)", forHTTPHeaderField: "Authorization")
    if let jsonBody {
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.httpBody = jsonBody
    }
    let (data, http) = try await perform(request)
    guard (200..<300).contains(http.statusCode) else {
      let body = String(data: data, encoding: .utf8) ?? ""
      throw MicrocodeError.auth(RelayVerification.humanReadableError(status: http.statusCode, body: body))
    }
    return data
  }

  private func dpopRequest(
    method: String,
    path: String,
    accountId: String,
    scopes: [String],
    clerkJWT: String,
    jsonBody: Data? = nil
  ) async throws -> Data {
    let sortedScope = scopes.sorted().joined(separator: " ")
    let cacheKey = "\(accountId)\u{0}\(sortedScope)"
    for attempt in 0..<2 {
      let accessToken = try await cachedOrExchangeToken(
        cacheKey: cacheKey,
        scope: sortedScope,
        clerkJWT: clerkJWT,
        forceRefresh: attempt == 1
      )
      let url = relayURL.appending(path: path)
      let proof = try DpopProof.create(
        method: method,
        url: url.absoluteString,
        accessToken: accessToken,
        key: dpopKey
      )
      var request = URLRequest(url: url)
      request.httpMethod = method
      request.cachePolicy = .reloadIgnoringLocalCacheData
      request.setValue("DPoP \(accessToken)", forHTTPHeaderField: "Authorization")
      request.setValue(proof, forHTTPHeaderField: "dpop")
      if let jsonBody {
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = jsonBody
      }
      let (data, http) = try await perform(request)
      if (200..<300).contains(http.statusCode) {
        return data
      }
      if attempt == 0, http.statusCode == 401, Self.isInvalidBearer(data) {
        tokenCache.removeValue(forKey: cacheKey)
        continue
      }
      let body = String(data: data, encoding: .utf8) ?? ""
      throw MicrocodeError.auth(RelayVerification.humanReadableError(status: http.statusCode, body: body))
    }
    throw MicrocodeError.auth("Relay authentication failed.")
  }

  private func cachedOrExchangeToken(
    cacheKey: String,
    scope: String,
    clerkJWT: String,
    forceRefresh: Bool
  ) async throws -> String {
    if !forceRefresh,
      let cached = tokenCache[cacheKey],
      cached.expiresAt.timeIntervalSinceNow > 5
    {
      return cached.token
    }
    let exchanged = try await exchangeDpopToken(scope: scope, clerkJWT: clerkJWT)
    tokenCache[cacheKey] = exchanged
    return exchanged.token
  }

  private func exchangeDpopToken(
    scope: String,
    clerkJWT: String
  ) async throws -> (token: String, expiresAt: Date) {
    let url = relayURL.appending(path: "v1/client/dpop-token")
    let proof = try DpopProof.create(
      method: "POST",
      url: url.absoluteString,
      accessToken: nil,
      key: dpopKey
    )
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.cachePolicy = .reloadIgnoringLocalCacheData
    request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
    request.setValue(proof, forHTTPHeaderField: "dpop")
    request.httpBody = Self.formBody([
      "grant_type": "urn:ietf:params:oauth:grant-type:token-exchange",
      "subject_token": clerkJWT,
      "subject_token_type": "urn:ietf:params:oauth:token-type:jwt",
      "requested_token_type": "urn:ietf:params:oauth:token-type:access_token",
      "resource": relayOrigin,
      "scope": scope,
      "client_id": clientId,
    ])
    let (data, http) = try await perform(request)
    guard (200..<300).contains(http.statusCode) else {
      let body = String(data: data, encoding: .utf8) ?? ""
      throw MicrocodeError.auth(RelayVerification.humanReadableError(status: http.statusCode, body: body))
    }
    let root = try JSONDictionary.object(from: data)
    guard let accessToken = JSONDictionary.string(root, "access_token"), !accessToken.isEmpty else {
      throw MicrocodeError.auth("Relay token exchange returned no access token.")
    }
    let expiresIn = (root["expires_in"] as? Double)
      ?? Double(JSONDictionary.int(root, "expires_in") ?? 60)
    return (token: accessToken, expiresAt: Date().addingTimeInterval(expiresIn))
  }

  private var relayOrigin: String {
    guard var components = URLComponents(url: relayURL, resolvingAgainstBaseURL: false) else {
      return relayURL.absoluteString
    }
    components.path = ""
    components.query = nil
    components.fragment = nil
    let value = components.string ?? relayURL.absoluteString
    return value.hasSuffix("/") ? String(value.dropLast()) : value
  }

  private func perform(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    let (data, response) = try await session.data(for: request)
    guard let http = response as? HTTPURLResponse else {
      throw MicrocodeError.transport("Unexpected response from relay.")
    }
    return (data, http)
  }

  private static func isInvalidBearer(_ data: Data) -> Bool {
    guard let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
      let reason = JSONDictionary.string(object, "reason")?
        .trimmingCharacters(in: .whitespacesAndNewlines)
        .lowercased()
    else { return false }
    return reason == "invalid_bearer"
  }

  private static func formatLocationLabel(_ observed: [String: Any]) -> String? {
    let place = [
      JSONDictionary.string(observed, "city"),
      JSONDictionary.string(observed, "country"),
    ]
    .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
    .filter { !$0.isEmpty }
    .joined(separator: ", ")
    let org = JSONDictionary.string(observed, "asOrganization")?
      .trimmingCharacters(in: .whitespacesAndNewlines)
    if !place.isEmpty, let org, !org.isEmpty {
      return "\(place) · \(org)"
    }
    if !place.isEmpty { return place }
    if let org, !org.isEmpty { return org }
    return nil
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
}
