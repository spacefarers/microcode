import Foundation

public struct ClientPresentation: Sendable {
  public var surface: String
  public var deviceType: String
  public var os: String
  public var appVersion: String

  public init(surface: String, deviceType: String, os: String, appVersion: String = "0.0.0-dev") {
    self.surface = surface
    self.deviceType = deviceType
    self.os = os
    self.appVersion = appVersion
  }

  public static let mac = ClientPresentation(surface: "desktop", deviceType: "desktop", os: "macos")
  public static let ios = ClientPresentation(surface: "mobile", deviceType: "mobile", os: "ios")
}

public actor EnvironmentHTTP {
  private let session: URLSession

  public init(session: URLSession? = nil) {
    if let session {
      self.session = session
    } else {
      let configuration = URLSessionConfiguration.ephemeral
      configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
      configuration.urlCache = nil
      self.session = URLSession(configuration: configuration)
    }
  }

  public func fetchDescriptor(httpBaseURL: URL) async throws -> EnvironmentDescriptor {
    let url = httpBaseURL.appending(path: String(ProductIdentity.environmentDescriptorPath.dropFirst()))
    var request = URLRequest(url: url)
    request.cachePolicy = .reloadIgnoringLocalCacheData
    let (data, response) = try await session.data(for: request)
    try throwIfNeeded(response, data: data)
    return try EnvironmentDescriptor.decode(try JSONDictionary.object(from: data))
  }

  public func fetchEnvironmentDescriptor(httpBaseURL: URL) async throws -> (
    environmentId: String,
    label: String?,
    protocolVersion: Int
  ) {
    let url = httpBaseURL.appending(path: String(ProductIdentity.environmentDescriptorPath.dropFirst()))
    var request = URLRequest(url: url)
    request.httpMethod = "GET"
    request.cachePolicy = .reloadIgnoringLocalCacheData
    let (data, response) = try await session.data(for: request)
    try throwIfNeeded(response, data: data)
    let object = try JSONDictionary.object(from: data)
    guard let environmentId = JSONDictionary.string(object, "environmentId"), !environmentId.isEmpty else {
      throw MicrocodeError.decode("Environment descriptor is missing environmentId.")
    }
    let rawLabel = JSONDictionary.string(object, "label")?.trimmingCharacters(in: .whitespacesAndNewlines)
    let label = (rawLabel?.isEmpty == false) ? rawLabel : nil
    let protocolVersion = JSONDictionary.int(object, "orchestrationProtocolVersion") ?? 1
    return (environmentId: environmentId, label: label, protocolVersion: protocolVersion)
  }

  public func exchangeToken(
    httpBaseURL: URL,
    credential: String,
    dpopProof: String?,
    presentation: ClientPresentation,
    dpopKeyThumbprint: String? = nil
  ) async throws -> AccessSession {
    var request = URLRequest(url: httpBaseURL.appending(path: "oauth/token"))
    request.httpMethod = "POST"
    request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
    if let dpopProof {
      request.setValue(dpopProof, forHTTPHeaderField: "DPoP")
    }
    let fields = [
      "grant_type": "urn:ietf:params:oauth:grant-type:token-exchange",
      "subject_token": credential,
      "subject_token_type": "urn:t3:params:oauth:token-type:environment-bootstrap",
      "requested_token_type": "urn:ietf:params:oauth:token-type:access_token",
      "client_label": ProductIdentity.productName,
      "client_device_type": presentation.deviceType,
      "client_os": presentation.os,
    ]
    request.httpBody = formBody(fields)
    let (data, response) = try await session.data(for: request)
    try throwIfNeeded(response, data: data, dpopKeyThumbprint: dpopKeyThumbprint)
    let object = try JSONDictionary.object(from: data)
    guard let token = JSONDictionary.string(object, "access_token") else {
      throw MicrocodeError.auth("Token exchange returned no access token.")
    }
    let expires = (object["expires_in"] as? Double) ?? Double(JSONDictionary.int(object, "expires_in") ?? 3600)
    return AccessSession(
      accessToken: token,
      tokenType: JSONDictionary.string(object, "token_type") ?? (dpopProof == nil ? "Bearer" : "DPoP"),
      expiresAt: Date().addingTimeInterval(expires),
      dpopBound: dpopProof != nil
    )
  }

  public func mintRPCTicket(
    httpBaseURL: URL,
    session access: AccessSession,
    dpopKey: DpopKey?
  ) async throws -> String {
    let path = "api/auth/websocket-ticket/rpc"
    do {
      return try await mintTicket(httpBaseURL: httpBaseURL, path: path, access: access, dpopKey: dpopKey)
    } catch let error as MicrocodeError {
      if case .auth(let message) = error, message.contains("404") {
        return try await mintTicket(
          httpBaseURL: httpBaseURL,
          path: "api/auth/websocket-ticket",
          access: access,
          dpopKey: dpopKey
        )
      }
      throw error
    }
  }

  public func authorizedJSON(
    httpBaseURL: URL,
    path: String,
    query: [URLQueryItem] = [],
    access: AccessSession,
    dpopKey: DpopKey?
  ) async throws -> AnySendable {
    var components = URLComponents(url: httpBaseURL.appending(path: path), resolvingAgainstBaseURL: false)!
    if !query.isEmpty { components.queryItems = query }
    guard let url = components.url else { throw MicrocodeError.transport("Bad URL.") }
    var request = URLRequest(url: url)
    request.cachePolicy = .reloadIgnoringLocalCacheData
    request.setValue(ProductIdentity.orchestrationProtocolVersion.description, forHTTPHeaderField: ProductIdentity.orchestrationProtocolHeader)
    try authorize(&request, access: access, dpopKey: dpopKey, method: "GET")
    let (data, response) = try await session.data(for: request)
    try throwIfNeeded(response, data: data)
    return AnySendable(try JSONSerialization.jsonObject(with: data))
  }

  private func mintTicket(
    httpBaseURL: URL,
    path: String,
    access: AccessSession,
    dpopKey: DpopKey?
  ) async throws -> String {
    var request = URLRequest(url: httpBaseURL.appending(path: path))
    request.httpMethod = "POST"
    try authorize(&request, access: access, dpopKey: dpopKey, method: "POST")
    let (data, response) = try await session.data(for: request)
    if let http = response as? HTTPURLResponse, http.statusCode == 404 {
      throw MicrocodeError.auth(Self.humanReadableError(status: 404, body: ""))
    }
    try throwIfNeeded(response, data: data)
    let object = try JSONDictionary.object(from: data)
    guard let ticket = JSONDictionary.string(object, "ticket") else {
      throw MicrocodeError.auth("Websocket ticket mint returned no ticket.")
    }
    return ticket
  }

  private func authorize(_ request: inout URLRequest, access: AccessSession, dpopKey: DpopKey?, method: String)
    throws
  {
    if access.dpopBound, let dpopKey, let url = request.url?.absoluteString {
      request.setValue("DPoP \(access.accessToken)", forHTTPHeaderField: "Authorization")
      request.setValue(
        try DpopProof.create(method: method, url: url, accessToken: access.accessToken, key: dpopKey),
        forHTTPHeaderField: "DPoP"
      )
    } else {
      request.setValue("Bearer \(access.accessToken)", forHTTPHeaderField: "Authorization")
    }
  }

  public static func humanReadableError(
    status: Int,
    body: String,
    dpopKeyThumbprint: String? = nil
  ) -> String {
    let trimmed = body.trimmingCharacters(in: .whitespacesAndNewlines)
    if let data = trimmed.data(using: .utf8),
      let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    {
      let reasons = [
        JSONDictionary.string(object, "credentialFailureReason"),
        JSONDictionary.string(object, "reason"),
        JSONDictionary.string(object, "code"),
        JSONDictionary.string(object, "_tag"),
      ].compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }

      if status == 403 && reasons.contains("connect_approval_pending") {
        if let thumbprint = dpopKeyThumbprint?.trimmingCharacters(in: .whitespacesAndNewlines),
          !thumbprint.isEmpty
        {
          let code = RelayVerification.connectDeviceCode(thumbprint: thumbprint)
          return "Approve this device on the host. It shows code \(code)."
        }
        return "This device is waiting for approval on the host."
      }
      if reasons.contains("session_expired") {
        return "Your session expired. Pair this device again."
      }
      if reasons.contains(where: { ["invalid_pairing_code", "pairing_expired", "invalid_token"].contains($0) }) {
        return "That pairing link or code is invalid or expired. Generate a new one and try again."
      }
      if reasons.contains("session_revoked") {
        return "Your session was revoked. Pair this device again."
      }
      if reasons.contains("auth_invalid") || status == 401 {
        return "Authentication failed. Pair this device again."
      }
      if status == 403 {
        return "This device doesn't have permission for that environment."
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
      return "Request failed (HTTP \(status))."
    }

    if status == 401 {
      return "Authentication failed. Pair this device again."
    }
    if status == 403 {
      return "This device doesn't have permission for that environment."
    }
    return "Request failed (HTTP \(status))."
  }

  private func throwIfNeeded(
    _ response: URLResponse,
    data: Data,
    dpopKeyThumbprint: String? = nil
  ) throws {
    guard let http = response as? HTTPURLResponse else { return }
    guard (200..<300).contains(http.statusCode) else {
      let body = String(data: data, encoding: .utf8) ?? ""
      throw MicrocodeError.auth(
        Self.humanReadableError(
          status: http.statusCode,
          body: body,
          dpopKeyThumbprint: dpopKeyThumbprint
        )
      )
    }
  }

  private func formBody(_ fields: [String: String]) -> Data {
    var allowed = CharacterSet.alphanumerics
    allowed.insert(charactersIn: "-._~")
    let encoded = fields.map { key, value in
      let escaped = value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
      return "\(key)=\(escaped)"
    }.joined(separator: "&")
    return Data(encoded.utf8)
  }
}

public enum SocketURLBuilder {
  public static func rpcURL(
    wsBaseURL: URL,
    ticket: String?,
    dpopProof: String?,
    presentation: ClientPresentation,
    directBearer: String?,
    connectionMethod: String? = nil
  ) -> URL {
    var components = URLComponents(url: wsBaseURL, resolvingAgainstBaseURL: false)!
    components.path = "/ws"
    var items = [
      URLQueryItem(name: "orchestrationProtocol", value: "\(ProductIdentity.orchestrationProtocolVersion)"),
      URLQueryItem(name: "clientCapabilities", value: "settingsSecretReferences,httpUsageLimitSources"),
      URLQueryItem(name: "frameParts", value: "1"),
      URLQueryItem(name: "ackWindow", value: "4"),
      URLQueryItem(name: "clientSurface", value: presentation.surface),
      URLQueryItem(name: "clientAppVersion", value: presentation.appVersion),
      URLQueryItem(name: "clientOs", value: presentation.os),
    ]
    if let ticket { items.append(URLQueryItem(name: "wsTicket", value: ticket)) }
    if let dpopProof { items.append(URLQueryItem(name: "dpop", value: dpopProof)) }
    if let connectionMethod, !connectionMethod.isEmpty {
      items.append(URLQueryItem(name: "connectionMethod", value: connectionMethod))
    }
    components.queryItems = items
    return components.url!
  }

  public static func upgradeHTU(wsBaseURL: URL) -> String {
    var components = URLComponents(url: wsBaseURL, resolvingAgainstBaseURL: false)!
    switch components.scheme?.lowercased() {
    case "wss", "https": components.scheme = "https"
    default: components.scheme = "http"
    }
    components.path = "/ws"
    components.query = nil
    components.fragment = nil
    return components.string ?? wsBaseURL.absoluteString
  }
}
