import Foundation
import Testing

@testable import MicrocodeCore

@Test func pairingURLReadsHashToken() throws {
  let target = try PairingTargetResolver.resolve(pairingURL: "http://127.0.0.1:3883/pair#token=ABCD1234")
  #expect(target.credential == "ABCD1234")
  #expect(target.httpBaseURL.absoluteString == "http://127.0.0.1:3883/")
  #expect(target.wsBaseURL.absoluteString == "ws://127.0.0.1:3883/")
}

@Test func pairingAppLinkUnwrapsNestedURL() throws {
  let nested = "http://192.168.1.8:3883/pair#token=ZZZZ9999"
  var allowed = CharacterSet.urlQueryAllowed
  allowed.remove(charactersIn: ":/?#[]@!$&'()*+,;=")
  let link = "microcode://pair?pairingUrl=\(nested.addingPercentEncoding(withAllowedCharacters: allowed)!)"
  let target = try PairingTargetResolver.resolve(pairingURL: link)
  #expect(target.credential == "ZZZZ9999")
  #expect(target.httpBaseURL.host == "192.168.1.8")
}

@Test func pairingHostAndCode() throws {
  let target = try PairingTargetResolver.resolve(host: "mac.local:3883", pairingCode: "CODECODECODE")
  #expect(target.credential == "CODECODECODE")
  #expect(target.httpBaseURL.scheme == "https")
}

@Test func pairingLoopbackHostUsesHTTP() throws {
  let target = try PairingTargetResolver.resolve(host: "127.0.0.1:3883", pairingCode: "CODECODECODE")
  #expect(target.httpBaseURL.scheme == "http")
  #expect(target.httpBaseURL.port == 3883)
  #expect(target.wsBaseURL.scheme == "ws")
}

@Test func pairingPasteSplitsHostAndCode() {
  let split = PairingTargetResolver.splitInput("http://127.0.0.1:3883/pair#token=ABCD1234")
  #expect(split.code == "ABCD1234")
  #expect(split.host.contains("127.0.0.1:3883"))
}

@Test func appDisplayNameMatchesShippingProduct() {
  #expect(ProductIdentity.appDisplayName == "Microcode")
  #expect(ProductIdentity.productName == "Microcode")
  #expect(ProductIdentity.defaultPairingHost == "127.0.0.1:3883")
}

@Test func pairingCopyMatchesShippingScreens() {
  #expect(PairingCopy.addEnvironmentDesktop == "Add Environment")
  #expect(PairingCopy.host == "Host")
  #expect(PairingCopy.pairingCode == "Pairing code")
  #expect(PairingCopy.pasteURL == "Paste a full pairing URL here to fill both fields automatically.")
  #expect(PairingCopy.address == "Address")
  #expect(PairingCopy.code == "Code")
  #expect(PairingCopy.orAddressAndCode == "Or enter the address and code")
  #expect(PairingCopy.connect == "Connect")
}

@Test func pairingLocalhostUsesHTTP() throws {
  let target = try PairingTargetResolver.resolve(host: "localhost:3883", pairingCode: "CODECODECODE")
  #expect(target.httpBaseURL.scheme == "http")
}
