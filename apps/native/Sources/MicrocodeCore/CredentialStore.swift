import Foundation
import Security

public protocol CredentialStore: Sendable {
  func save(environmentId: String, session: AccessSession, key: DpopKey?) throws
  func load(environmentId: String) throws -> (AccessSession, DpopKey?)?
  func remove(environmentId: String) throws
}

public final class MemoryCredentialStore: CredentialStore, @unchecked Sendable {
  private var sessions: [String: (AccessSession, DpopKey?)] = [:]
  private let lock = NSLock()

  public init() {}

  public func save(environmentId: String, session: AccessSession, key: DpopKey?) throws {
    lock.lock()
    sessions[environmentId] = (session, key)
    lock.unlock()
  }

  public func load(environmentId: String) throws -> (AccessSession, DpopKey?)? {
    lock.lock()
    defer { lock.unlock() }
    return sessions[environmentId]
  }

  public func remove(environmentId: String) throws {
    lock.lock()
    sessions.removeValue(forKey: environmentId)
    lock.unlock()
  }
}

public final class KeychainCredentialStore: CredentialStore, @unchecked Sendable {
  private let service: String

  public init(service: String = ProductIdentity.appIdDev) {
    self.service = service
  }

  public func save(environmentId: String, session: AccessSession, key: DpopKey?) throws {
    var payload: [String: Any] = [
      "accessToken": session.accessToken,
      "tokenType": session.tokenType,
      "expiresAt": session.expiresAt.timeIntervalSince1970,
      "dpopBound": session.dpopBound,
    ]
    if let key {
      payload["dpopKey"] = key.rawRepresentation.base64EncodedString()
    }
    let data = try JSONSerialization.data(withJSONObject: payload)
    try write(account: environmentId, data: data)
  }

  public func load(environmentId: String) throws -> (AccessSession, DpopKey?)? {
    guard let data = try read(account: environmentId) else { return nil }
    let object = try JSONDictionary.object(from: data)
    guard let token = JSONDictionary.string(object, "accessToken") else { return nil }
    let session = AccessSession(
      accessToken: token,
      tokenType: JSONDictionary.string(object, "tokenType") ?? "DPoP",
      expiresAt: Date(timeIntervalSince1970: (object["expiresAt"] as? Double) ?? 0),
      dpopBound: JSONDictionary.bool(object, "dpopBound") ?? false
    )
    var key: DpopKey?
    if let encoded = JSONDictionary.string(object, "dpopKey"), let raw = Data(base64Encoded: encoded) {
      key = try DpopKey(rawRepresentation: raw)
    }
    return (session, key)
  }

  public func remove(environmentId: String) throws {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: environmentId,
    ]
    SecItemDelete(query as CFDictionary)
  }

  private func write(account: String, data: Data) throws {
    try remove(environmentId: account)
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecValueData as String: data,
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ]
    var status = SecItemAdd(query as CFDictionary, nil)
    if status == errSecDuplicateItem {
      let update: [String: Any] = [kSecValueData as String: data]
      status = SecItemUpdate(
        [
          kSecClass as String: kSecClassGenericPassword,
          kSecAttrService as String: service,
          kSecAttrAccount as String: account,
        ] as CFDictionary,
        update as CFDictionary
      )
    }
    guard status == errSecSuccess else {
      throw MicrocodeError.auth("Could not save credentials.")
    }
  }

  private func read(account: String) throws -> Data? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess else { throw MicrocodeError.auth("Could not read credentials.") }
    return item as? Data
  }
}
