import Foundation

/// Values copied from `packages/shared/src/productIdentity.ts`. Native clients
/// must not invent a second set of ids, ports, or schemes.
public enum ProductIdentity: Sendable {
  public static let productName = "Microcode"
  public static let appDisplayName = "Microcode"
  public static let connectProductName = "Microcode Connect"
  public static let defaultServerPort = 3883
  public static var defaultPairingHost: String { "127.0.0.1:\(defaultServerPort)" }
  public static let urlScheme = "microcode"
  public static let urlSchemeDev = "microcode-dev"
  public static let appId = "com.spacefarers.microcode"
  public static let appIdDev = "com.spacefarers.microcode.dev"
  public static let defaultRelayURL = URL(string: "https://relay.microcode.yangm.tech")!
  public static let defaultClerkPublishableKey = "pk_test_aW5zcGlyZWQtcG9sZWNhdC0xNDAzLmNsZXJrLmFjY291bnRzLmRldiQ"
  public static let defaultClerkJWTTemplate = "t3-relay"
  public static let relayClientId = "t3-mobile"
  public static let oauthCallbackURL = URL(string: "microcode://oauth-callback")!
  public static let orchestrationProtocolVersion = 2
  public static let orchestrationProtocolHeader = "x-t3-orchestration-protocol"
  public static let environmentDescriptorPath = "/.well-known/t3/environment"

  public static func clerkFrontendAPI(publishableKey: String = defaultClerkPublishableKey) -> URL? {
    let trimmed = publishableKey.trimmingCharacters(in: .whitespacesAndNewlines)
    let parts = trimmed.split(separator: "_", omittingEmptySubsequences: false)
    guard parts.count >= 3 else { return nil }
    let encoded = parts.dropFirst(2).joined(separator: "_")
    guard !encoded.isEmpty,
      let data = Base64URL.decode(encoded),
      var host = String(data: data, encoding: .utf8)
    else { return nil }
    if host.hasSuffix("$") {
      host.removeLast()
    }
    host = host.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !host.isEmpty, !host.contains("/") else { return nil }
    return URL(string: "https://\(host)")
  }
}
