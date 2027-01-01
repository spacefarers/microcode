import CryptoKit
import Foundation
import Testing

@testable import MicrocodeCore

@Test func dpopProofHasExpectedShapeAndAth() throws {
  let key = DpopKey()
  let proof = try DpopProof.create(
    method: "post",
    url: "https://relay.example.test/oauth/token?debug=1#ignored",
    accessToken: "access-token",
    key: key,
    now: Date(timeIntervalSince1970: 1_700_000_000),
    jti: "jti-1"
  )
  let parts = proof.split(separator: ".")
  #expect(parts.count == 3)
  let header = try json(Base64URL.decode(String(parts[0]))!)
  let payload = try json(Base64URL.decode(String(parts[1]))!)
  #expect(header["typ"] as? String == "dpop+jwt")
  #expect(header["alg"] as? String == "ES256")
  #expect(payload["htm"] as? String == "POST")
  #expect(payload["htu"] as? String == "https://relay.example.test/oauth/token")
  #expect(payload["ath"] as? String == Base64URL.encode(Data(SHA256.hash(data: Data("access-token".utf8)))))
  let signature = try #require(Base64URL.decode(String(parts[2])))
  #expect(signature.count == 64)
  let verified = key.privateKey.publicKey.isValidSignature(
    try P256.Signing.ECDSASignature(rawRepresentation: signature),
    for: Data("\(parts[0]).\(parts[1])".utf8)
  )
  #expect(verified)
}

@Test func dpopThumbprintIsStable() {
  let key = DpopKey()
  #expect(key.thumbprint == key.thumbprint)
  #expect(!key.thumbprint.isEmpty)
}

private func json(_ data: Data) throws -> [String: Any] {
  try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
}
