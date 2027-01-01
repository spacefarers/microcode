import Testing

@testable import MicrocodeCore

@Test func ansiParserExtractsColorsAndStripsControls() {
  let raw = "\u{1B}]0;title\u{07}\u{1B}[32mPASS\u{1B}[0m \u{1B}[2Kplain \u{1B}[31mERR\u{1B}[0m"
  let segments = AnsiParser.parse(raw)
  #expect(AnsiParser.strip(raw) == "PASS plain ERR")
  #expect(segments.first(where: { $0.text == "PASS" })?.foreground == 32)
  #expect(segments.first(where: { $0.text == "ERR" })?.foreground == 31)
}
