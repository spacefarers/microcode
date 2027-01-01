import CryptoKit
import Foundation

public struct DpopPublicJWK: Equatable, Sendable, Codable {
  public var kty: String
  public var crv: String
  public var x: String
  public var y: String

  public init(kty: String = "EC", crv: String = "P-256", x: String, y: String) {
    self.kty = kty
    self.crv = crv
    self.x = x
    self.y = y
  }
}

/// P-256 key used for DPoP proofs. Matches the iOS native module: 32-byte
/// private scalar, 65-byte uncompressed public point, ES256 `r‖s` signatures.
public struct DpopKey: Sendable {
  public let privateKey: P256.Signing.PrivateKey

  public init() {
    self.privateKey = P256.Signing.PrivateKey()
  }

  public init(rawRepresentation: Data) throws {
    self.privateKey = try P256.Signing.PrivateKey(rawRepresentation: rawRepresentation)
  }

  public var rawRepresentation: Data { privateKey.rawRepresentation }

  public var publicJWK: DpopPublicJWK {
    let x963 = privateKey.publicKey.x963Representation
    let x = x963.subdata(in: 1..<33)
    let y = x963.subdata(in: 33..<65)
    return DpopPublicJWK(x: Base64URL.encode(x), y: Base64URL.encode(y))
  }

  public var thumbprint: String {
    // RFC 7638: SHA-256 over required members in lexicographic order.
    let json = "{\"crv\":\"\(publicJWK.crv)\",\"kty\":\"\(publicJWK.kty)\",\"x\":\"\(publicJWK.x)\",\"y\":\"\(publicJWK.y)\"}"
    return Base64URL.encode(Data(SHA256.hash(data: Data(json.utf8))))
  }

  public func sign(_ signingInput: Data) throws -> Data {
    try privateKey.signature(for: signingInput).rawRepresentation
  }
}

public enum DpopProof {
  public static func normalizeHtu(_ url: String) -> String? {
    guard var components = URLComponents(string: url) else { return nil }
    components.fragment = nil
    components.query = nil
    return components.string
  }

  public static func create(
    method: String,
    url: String,
    accessToken: String? = nil,
    key: DpopKey,
    now: Date = Date(),
    jti: String = UUID().uuidString.lowercased()
  ) throws -> String {
    guard let htu = normalizeHtu(url) else {
      throw MicrocodeError.auth("DPoP URL is invalid.")
    }
    let header: [String: Any] = [
      "typ": "dpop+jwt",
      "alg": "ES256",
      "jwk": [
        "kty": key.publicJWK.kty,
        "crv": key.publicJWK.crv,
        "x": key.publicJWK.x,
        "y": key.publicJWK.y,
      ],
    ]
    var payload: [String: Any] = [
      "htm": method.uppercased(),
      "htu": htu,
      "jti": jti,
      "iat": Int(now.timeIntervalSince1970),
    ]
    if let accessToken {
      payload["ath"] = Base64URL.encode(Data(SHA256.hash(data: Data(accessToken.utf8))))
    }
    let headerSegment = Base64URL.encode(try JSONDictionary.data(from: header))
    let payloadSegment = Base64URL.encode(try JSONDictionary.data(from: payload))
    let signingInput = Data("\(headerSegment).\(payloadSegment)".utf8)
    let signature = try key.sign(signingInput)
    return "\(headerSegment).\(payloadSegment).\(Base64URL.encode(signature))"
  }
}
