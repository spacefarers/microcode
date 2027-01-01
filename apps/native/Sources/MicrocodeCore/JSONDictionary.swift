import Foundation

public enum JSONDictionary {
  public static func object(from data: Data) throws -> [String: Any] {
    let value = try JSONSerialization.jsonObject(with: data)
    guard let object = value as? [String: Any] else {
      throw MicrocodeError.decode("Expected a JSON object.")
    }
    return object
  }

  public static func array(from data: Data) throws -> [Any] {
    let value = try JSONSerialization.jsonObject(with: data)
    if let array = value as? [Any] { return array }
    return [value]
  }

  public static func data(from object: Any) throws -> Data {
    try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
  }

  public static func string(_ object: [String: Any], _ key: String) -> String? {
    object[key] as? String
  }

  public static func int(_ object: [String: Any], _ key: String) -> Int? {
    if let value = object[key] as? Int { return value }
    if let value = object[key] as? Double { return Int(value) }
    return nil
  }

  public static func bool(_ object: [String: Any], _ key: String) -> Bool? {
    object[key] as? Bool
  }

  public static func dict(_ object: [String: Any], _ key: String) -> [String: Any]? {
    object[key] as? [String: Any]
  }

  public static func array(_ object: [String: Any], _ key: String) -> [Any]? {
    object[key] as? [Any]
  }
}

public enum MicrocodeError: Error, LocalizedError, Sendable {
  case pairing(String)
  case auth(String)
  case transport(String)
  case decode(String)
  case rpc(String)
  case unsupported(String)

  public var errorDescription: String? {
    switch self {
    case .pairing(let message), .auth(let message), .transport(let message),
      .decode(let message), .rpc(let message), .unsupported(let message):
      return message
    }
  }
}
