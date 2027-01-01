import Foundation

/// Minimal ANSI SGR segment representation so terminal output renders colors without raw escape codes.
public struct AnsiSegment: Equatable, Sendable {
  public var text: String
  public var foreground: Int?
  public var bold: Bool
  public var dim: Bool

  public init(text: String, foreground: Int? = nil, bold: Bool = false, dim: Bool = false) {
    self.text = text
    self.foreground = foreground
    self.bold = bold
    self.dim = dim
  }
}

public enum AnsiParser {
  /// Parses ANSI SGR sequences into styled segments and strips non-display CSI/OSC control codes.
  public static func parse(_ raw: String) -> [AnsiSegment] {
    var segments: [AnsiSegment] = []
    var buffer = ""
    var fg: Int? = nil
    var bold = false
    var dim = false

    func flush() {
      if !buffer.isEmpty {
        segments.append(AnsiSegment(text: buffer, foreground: fg, bold: bold, dim: dim))
        buffer.removeAll(keepingCapacity: true)
      }
    }

    let chars = Array(raw)
    var i = 0
    while i < chars.count {
      let c = chars[i]
      if c == "\u{1B}", i + 1 < chars.count {
        let next = chars[i + 1]
        if next == "[" {
          // CSI sequence: ESC [ params final
          var j = i + 2
          while j < chars.count && !(chars[j] >= "@" && chars[j] <= "~") {
            j += 1
          }
          if j < chars.count {
            let final = chars[j]
            if final == "m" {
              flush()
              let paramsStr = String(chars[(i + 2)..<j])
              let codes = paramsStr.isEmpty ? [0] : paramsStr.split(separator: ";").compactMap { Int($0) }
              var idx = 0
              while idx < codes.count {
                let code = codes[idx]
                switch code {
                case 0:
                  fg = nil; bold = false; dim = false
                case 1: bold = true
                case 2: dim = true
                case 22: bold = false; dim = false
                case 39: fg = nil
                case 30...37, 90...97: fg = code
                case 38:
                  if idx + 2 < codes.count, codes[idx + 1] == 5 {
                    fg = 1000 + codes[idx + 2]
                    idx += 2
                  } else if idx + 4 < codes.count, codes[idx + 1] == 2 {
                    idx += 4
                  }
                default: break
                }
                idx += 1
              }
            }
            i = j + 1
            continue
          }
        } else if next == "]" {
          // OSC sequence: ESC ] ... BEL or ST
          var j = i + 2
          while j < chars.count {
            if chars[j] == "\u{07}" { j += 1; break }
            if chars[j] == "\u{1B}", j + 1 < chars.count, chars[j + 1] == "\\" { j += 2; break }
            j += 1
          }
          i = j
          continue
        }
      }
      if c == "\r" {
        if i + 1 < chars.count, chars[i + 1] == "\n" {
          i += 1
          continue
        }
        i += 1
        continue
      }
      buffer.append(c)
      i += 1
    }
    flush()
    return segments
  }

  public static func strip(_ raw: String) -> String {
    parse(raw).map(\.text).joined()
  }
}
