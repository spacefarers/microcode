import Foundation

public struct PairingTarget: Equatable, Sendable {
  public var credential: String
  public var httpBaseURL: URL
  public var wsBaseURL: URL

  public init(credential: String, httpBaseURL: URL, wsBaseURL: URL) {
    self.credential = credential
    self.httpBaseURL = httpBaseURL
    self.wsBaseURL = wsBaseURL
  }
}

public enum PairingCopy {
  public static let addEnvironment = "Add environment"
  public static let addEnvironmentDesktop = "Add Environment"
  public static let pairAnother = "Pair another environment to this client."
  public static let remoteLink = "Remote link"
  public static let remoteLinkDetail = "Enter a backend host and pairing code."
  public static let host = "Host"
  public static let pairingCode = "Pairing code"
  public static let pairingCodePlaceholder = "PAIRCODE"
  public static let pasteURL = "Paste a full pairing URL here to fill both fields automatically."
  public static let address = "Address"
  public static let code = "Code"
  public static let orAddressAndCode = "Or enter the address and code"
  public static let scanHint = "On desktop, open Sharing & access or run microcode pair."
  public static let localNetwork =
    "For machines on your local network or tailnet. The machine keeps its own provider credentials."
  public static let connect = "Connect"
  public static let addressPlaceholder = "192.168.1.100:\(ProductIdentity.defaultServerPort)"
}

public enum PairingTargetResolver {
  public static func resolve(pairingURL: String? = nil, host: String? = nil, pairingCode: String? = nil)
    throws -> PairingTarget
  {
    if let raw = pairingURL?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty {
      let unwrapped = readAppLink(raw) ?? raw
      guard let url = URL(string: unwrapped) else {
        throw MicrocodeError.pairing("Pairing URL is invalid.")
      }
      guard let scheme = url.scheme?.lowercased(), ["http", "https", "ws", "wss"].contains(scheme) else {
        throw MicrocodeError.pairing("Pairing URL is invalid.")
      }
      if let hosted = hostedPairing(url) {
        return hosted
      }
      guard let token = pairingToken(from: url), !token.isEmpty else {
        throw MicrocodeError.pairing("Pairing URL is missing its token.")
      }
      return try target(base: url, credential: token)
    }

    let hostValue = host?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let code = pairingCode?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    guard !hostValue.isEmpty else { throw MicrocodeError.pairing("Enter a backend URL.") }
    guard !code.isEmpty else { throw MicrocodeError.pairing("Enter a pairing code.") }
    return try target(base: normalizeHost(hostValue), credential: code)
  }

  public static func readAppLink(_ value: String) -> String? {
    guard let url = URL(string: value), let scheme = url.scheme?.lowercased() else { return nil }
    let allowed = scheme == ProductIdentity.urlScheme || scheme.hasPrefix("\(ProductIdentity.urlScheme)-")
    guard allowed, url.host == "pair" else { return nil }
    return URLComponents(url: url, resolvingAgainstBaseURL: false)?
      .queryItems?
      .first(where: { $0.name == "pairingUrl" })?
      .value?
      .trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private static func hostedPairing(_ url: URL) -> PairingTarget? {
    let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
    let host = items.first(where: { $0.name == "host" })?.value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let token = items.first(where: { $0.name == "token" })?.value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    guard !host.isEmpty, !token.isEmpty else { return nil }
    guard let base = try? normalizeHost(host) else { return nil }
    return try? target(base: base, credential: token)
  }

  private static func pairingToken(from url: URL) -> String? {
    if let fragment = url.fragment, !fragment.isEmpty {
      let params = URLComponents(string: "https://pair.invalid?\(fragment)")?.queryItems ?? []
      if let token = params.first(where: { $0.name == "token" })?.value?.trimmingCharacters(in: .whitespacesAndNewlines),
        !token.isEmpty
      {
        return token
      }
    }
    let search = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
    let token = search.first(where: { $0.name == "token" })?.value?.trimmingCharacters(in: .whitespacesAndNewlines)
    return (token?.isEmpty == false) ? token : nil
  }

  private static func normalizeHost(_ raw: String) throws -> URL {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    let withScheme = trimmed.contains("://") ? trimmed : "\(defaultScheme(for: trimmed))://\(trimmed)"
    guard var components = URLComponents(string: withScheme), let scheme = components.scheme?.lowercased()
    else {
      throw MicrocodeError.pairing("Backend URL is invalid.")
    }
    guard ["http", "https", "ws", "wss"].contains(scheme) else {
      throw MicrocodeError.pairing("Backend URL is invalid.")
    }
    components.path = "/"
    components.query = nil
    components.fragment = nil
    guard let url = components.url else { throw MicrocodeError.pairing("Backend URL is invalid.") }
    return url
  }

  /// Matches mobile `buildPairingUrl`: IP literals and loopback stay on HTTP.
  public static func defaultScheme(for host: String) -> String {
    let hostname = host.split(separator: "/").first.map(String.init) ?? host
    let bare = hostname.split(separator: ":").first.map(String.init) ?? hostname
    if bare == "localhost" || bare.hasSuffix(".localhost") { return "http" }
    let octets = bare.split(separator: ".")
    if octets.count == 4, octets.allSatisfy({ UInt8($0) != nil }) { return "http" }
    if hostname.contains(":") && hostname.contains("[") { return "http" }
    return "https"
  }

  public static func splitInput(_ raw: String) -> (host: String, code: String) {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return ("", "") }
    if let target = try? resolve(pairingURL: trimmed) {
      let host = target.httpBaseURL.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
      return (host, target.credential)
    }
    return (trimmed, "")
  }

  private static func target(base: URL, credential: String) throws -> PairingTarget {
    var http = URLComponents(url: base, resolvingAgainstBaseURL: false)!
    var ws = URLComponents(url: base, resolvingAgainstBaseURL: false)!
    switch http.scheme?.lowercased() {
    case "ws": http.scheme = "http"
    case "wss": http.scheme = "https"
    default: break
    }
    switch ws.scheme?.lowercased() {
    case "http": ws.scheme = "ws"
    case "https": ws.scheme = "wss"
    default: break
    }
    http.path = "/"
    ws.path = "/"
    http.query = nil
    ws.query = nil
    http.fragment = nil
    ws.fragment = nil
    guard let httpURL = http.url, let wsURL = ws.url else {
      throw MicrocodeError.pairing("Backend URL is invalid.")
    }
    return PairingTarget(credential: credential, httpBaseURL: httpURL, wsBaseURL: wsURL)
  }
}
