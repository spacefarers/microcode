import Foundation
import Testing

@testable import MicrocodeCore

@Test func clerkFrontendAPIDecodesPublishableKey() {
  let decoded = ProductIdentity.clerkFrontendAPI(
    publishableKey: "pk_test_aW5zcGlyZWQtcG9sZWNhdC0xNDAzLmNsZXJrLmFjY291bnRzLmRldiQ"
  )
  #expect(decoded?.absoluteString == "https://inspired-polecat-1403.clerk.accounts.dev")
  #expect(ProductIdentity.clerkFrontendAPI() == decoded)
  #expect(ProductIdentity.clerkFrontendAPI(publishableKey: "invalid") == nil)
  #expect(ProductIdentity.clerkFrontendAPI(publishableKey: "pk_test_") == nil)
  // "foo/bar$" in base64 must be rejected because it contains "/".
  #expect(ProductIdentity.clerkFrontendAPI(publishableKey: "pk_test_Zm9vL2JhciQ") == nil)
}

@Test func hostRequestCodeUsesCrockfordBase32AndIsDeterministic() {
  let allowed = Set("0123456789ABCDEFGHJKMNPQRSTVWXYZ")
  let first = RelayVerification.hostRequestCode(
    requestId: "hr_abcdefghijklmnop",
    hostKeyThumbprint: "thumbprint-example"
  )
  let second = RelayVerification.hostRequestCode(
    requestId: "hr_abcdefghijklmnop",
    hostKeyThumbprint: "thumbprint-example"
  )
  let different = RelayVerification.hostRequestCode(
    requestId: "hr_differentrequest",
    hostKeyThumbprint: "thumbprint-example"
  )
  #expect(first == second)
  #expect(first != different)
  #expect(first.count == 9)
  #expect(first[first.index(first.startIndex, offsetBy: 4)] == "-")
  let stripped = first.replacingOccurrences(of: "-", with: "")
  #expect(stripped.count == 8)
  #expect(stripped.allSatisfy { allowed.contains($0) })
}

@Test func connectDeviceCodeFormatsWithoutAmbiguousCharacters() {
  let forbidden = Set("01IO")
  let code = RelayVerification.connectDeviceCode(thumbprint: "AbCdEf9-_12345")
  #expect(code.count == 9)
  #expect(code[code.index(code.startIndex, offsetBy: 4)] == "-")
  let stripped = code.replacingOccurrences(of: "-", with: "")
  #expect(stripped.count == 8)
  #expect(stripped.allSatisfy { !forbidden.contains($0) })
  #expect(code == RelayVerification.connectDeviceCode(thumbprint: "AbCdEf9-_99999"))
}

@Test func relayHumanReadableErrorsCoverKnownCasesAndFallback() {
  let tunnelReleased = RelayVerification.humanReadableError(
    status: 200,
    body: "{\"offlineReason\":\"tunnel_released\"}"
  )
  #expect(tunnelReleased.localizedCaseInsensitiveContains("tunnel"))
  #expect(!tunnelReleased.contains("{"))

  let unavailable = RelayVerification.humanReadableError(
    status: 502,
    body: "{\"_tag\":\"RelayEnvironmentEndpointUnavailableError\",\"reason\":\"connection_refused\"}"
  )
  #expect(unavailable.localizedCaseInsensitiveContains("reach"))
  #expect(unavailable.contains("connection_refused"))

  let invalidDpop = RelayVerification.humanReadableError(
    status: 401,
    body: "{\"_tag\":\"RelayAuthInvalidError\",\"reason\":\"invalid_dpop\",\"dpopFailureReason\":\"time_window\"}"
  )
  #expect(invalidDpop.localizedCaseInsensitiveContains("dpop"))
  #expect(invalidDpop.localizedCaseInsensitiveContains("date and time"))

  let conflict = RelayVerification.humanReadableError(
    status: 409,
    body: "{\"code\":\"host_request_conflict\",\"status\":\"approved\"}"
  )
  #expect(conflict.localizedCaseInsensitiveContains("already handled"))

  let cleanMessage = RelayVerification.humanReadableError(
    status: 400,
    body: "{\"message\":\"Please update your client.\"}"
  )
  #expect(cleanMessage == "Please update your client.")

  let unknownJSON = RelayVerification.humanReadableError(
    status: 500,
    body: "{\"weird\":\"payload\",\"traceId\":\"abc123\"}"
  )
  #expect(unknownJSON == "Relay request failed (HTTP 500).")
  #expect(!unknownJSON.contains("{"))
  #expect(!unknownJSON.contains("weird"))
}

@Test func clerkOAuthCallbackParsesNonceSessionAndStripsFragments() {
  let normal = URL(string: "microcode://oauth-callback?rotating_token_nonce=abc123&created_session_id=sess_42")!
  let parsed = ClerkNativeAuth.parseOAuthCallbackParams(from: normal)
  #expect(parsed.rotatingTokenNonce == "abc123")
  #expect(parsed.createdSessionId == "sess_42")
  #expect(parsed.error == nil)

  let withLiteralHash = URL(string: "microcode://oauth-callback?rotating_token_nonce=xyz789#")!
  #expect(ClerkNativeAuth.parseOAuthCallbackParams(from: withLiteralHash).rotatingTokenNonce == "xyz789")

  let withEncodedHash = URL(string: "microcode://oauth-callback?rotating_token_nonce=xyz789%23trailing&__clerk_created_session=sess_99")!
  let parsedEncoded = ClerkNativeAuth.parseOAuthCallbackParams(from: withEncodedHash)
  #expect(parsedEncoded.rotatingTokenNonce == "xyz789")
  #expect(parsedEncoded.createdSessionId == "sess_99")

  let withError = URL(string: "microcode://oauth-callback?error=access_denied&error_description=Cancelled")!
  let parsedError = ClerkNativeAuth.parseOAuthCallbackParams(from: withError)
  #expect(parsedError.error == "access_denied")
  #expect(parsedError.errorDescription == "Cancelled")
}

@Test func clerkReplacementJWTGuardKeepsOriginalClientUnlessSessionsExist() {
  func fakeJWT(id: String) -> String {
    let payload = Base64URL.encode(Data("{\"id\":\"\(id)\"}".utf8))
    return "hdr.\(payload).sig"
  }
  let original = fakeJWT(id: "client_orig")
  let different = fakeJWT(id: "client_new")
  let emptyClient = Data("{\"response\":{\"id\":\"client_new\",\"sessions\":[]}}".utf8)
  let signedInClient = Data("{\"client\":{\"id\":\"client_new\",\"sessions\":[{\"id\":\"sess_1\"}]}}".utf8)

  #expect(ClerkNativeAuth.jwtClientID(original) == "client_orig")
  #expect(ClerkNativeAuth.shouldAdoptReplacementJWT(replacementJWT: original, preserveClientID: "client_orig", responseData: emptyClient))
  #expect(!ClerkNativeAuth.shouldAdoptReplacementJWT(replacementJWT: different, preserveClientID: "client_orig", responseData: emptyClient))
  #expect(ClerkNativeAuth.shouldAdoptReplacementJWT(replacementJWT: different, preserveClientID: "client_orig", responseData: signedInClient))
}
