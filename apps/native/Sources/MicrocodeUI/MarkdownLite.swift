import SwiftUI

enum MarkdownBlock: Equatable, Sendable {
  case prose(String)
  case code(language: String, body: String, closed: Bool)
}

enum MarkdownChunk: Equatable, Sendable {
  case heading(level: Int, text: String)
  case bullet(String)
  case orderedItem(marker: String, text: String)
  case taskItem(checked: Bool, text: String)
  case blockquote(String)
  case table([[String]])
  case horizontalRule
  case paragraph(String)
}

extension Array {
  subscript(safe index: Int) -> Element? {
    indices.contains(index) ? self[index] : nil
  }
}

struct MarkdownLite: View {
  let text: String
  var compact: Bool = false
  var bodyFontSize: CGFloat = 14
  @Environment(\.consolePalette) private var palette

  // Line-by-line fence state machine handles inline triple backticks and unclosed streaming fences.
  static func splitBlocks(_ text: String) -> [MarkdownBlock] {
    let normalized = text.replacingOccurrences(of: "\r\n", with: "\n")
    let lines = normalized.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
    var blocks: [MarkdownBlock] = []
    var proseLines: [String] = []
    var inFence = false
    var fenceMarker: Character = "`"
    var fenceLength = 0
    var fenceLanguage = ""
    var fenceLines: [String] = []

    func flushProse() {
      let joined = proseLines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
      if !joined.isEmpty {
        blocks.append(.prose(joined))
      }
      proseLines.removeAll(keepingCapacity: true)
    }

    for line in lines {
      if inFence {
        if isClosingFence(line, marker: fenceMarker, minLength: fenceLength) {
          blocks.append(.code(language: fenceLanguage, body: fenceLines.joined(separator: "\n"), closed: true))
          inFence = false
          fenceMarker = "`"
          fenceLength = 0
          fenceLanguage = ""
          fenceLines.removeAll(keepingCapacity: true)
        } else {
          fenceLines.append(line)
        }
      } else if let opening = parseOpeningFence(line) {
        flushProse()
        inFence = true
        fenceMarker = opening.marker
        fenceLength = opening.length
        fenceLanguage = opening.language
        fenceLines.removeAll(keepingCapacity: true)
      } else {
        proseLines.append(line)
      }
    }

    if inFence {
      blocks.append(.code(language: fenceLanguage, body: fenceLines.joined(separator: "\n"), closed: false))
    } else {
      flushProse()
    }
    return blocks
  }

  private static func stripLeadingSpaces(_ line: String, maxSpaces: Int = 3) -> Substring {
    var index = line.startIndex
    var count = 0
    while count < maxSpaces, index < line.endIndex, line[index] == " " {
      index = line.index(after: index)
      count += 1
    }
    return line[index...]
  }

  private static func parseOpeningFence(_ line: String) -> (marker: Character, length: Int, language: String)? {
    let trimmed = stripLeadingSpaces(line)
    guard let first = trimmed.first, first == "`" || first == "~" else { return nil }
    var count = 0
    var cursor = trimmed.startIndex
    while cursor < trimmed.endIndex, trimmed[cursor] == first {
      count += 1
      cursor = trimmed.index(after: cursor)
    }
    guard count >= 3 else { return nil }
    let info = trimmed[cursor...].trimmingCharacters(in: .whitespaces)
    // Backtick info strings cannot contain backticks, keeping inline ```code``` spans as prose.
    if first == "`", info.contains("`") { return nil }
    let language = info.split(whereSeparator: { $0.isWhitespace }).first.map(String.init) ?? ""
    return (first, count, language)
  }

  private static func isClosingFence(_ line: String, marker: Character, minLength: Int) -> Bool {
    let trimmed = stripLeadingSpaces(line)
    var count = 0
    var cursor = trimmed.startIndex
    while cursor < trimmed.endIndex, trimmed[cursor] == marker {
      count += 1
      cursor = trimmed.index(after: cursor)
    }
    guard count >= minLength else { return false }
    return trimmed[cursor...].allSatisfy { $0 == " " || $0 == "\t" }
  }

  static func chunks(_ lines: [String]) -> [MarkdownChunk] {
    var chunks: [MarkdownChunk] = []
    var index = 0
    while index < lines.count {
      let line = lines[index]
      if line.trimmingCharacters(in: .whitespaces).isEmpty {
        index += 1
        continue
      }
      if isTableStart(lines, at: index) {
        var rows: [[String]] = [cells(line)]
        index += 2
        while index < lines.count, lines[index].trimmingCharacters(in: .whitespaces).hasPrefix("|") {
          rows.append(cells(lines[index]))
          index += 1
        }
        chunks.append(.table(rows))
        continue
      }
      if let heading = parseHeading(line) {
        chunks.append(.heading(level: heading.level, text: heading.text))
        index += 1
        continue
      }
      if isHorizontalRule(line) {
        chunks.append(.horizontalRule)
        index += 1
        continue
      }
      if isBlockquoteLine(line) {
        var quoteLines: [String] = []
        while index < lines.count, isBlockquoteLine(lines[index]) {
          quoteLines.append(stripBlockquotePrefix(lines[index]))
          index += 1
        }
        chunks.append(.blockquote(quoteLines.joined(separator: "\n")))
        continue
      }
      if let task = parseTaskItem(line) {
        chunks.append(.taskItem(checked: task.checked, text: task.text))
        index += 1
        continue
      }
      if let bullet = parseBullet(line) {
        chunks.append(.bullet(bullet))
        index += 1
        continue
      }
      if let ordered = parseOrderedItem(line) {
        chunks.append(.orderedItem(marker: ordered.marker, text: ordered.text))
        index += 1
        continue
      }
      var paragraph = [line.trimmingCharacters(in: .whitespaces)]
      index += 1
      while index < lines.count {
        let next = lines[index]
        if startsBlock(lines, at: index) { break }
        paragraph.append(next.trimmingCharacters(in: .whitespaces))
        index += 1
      }
      chunks.append(.paragraph(paragraph.joined(separator: " ")))
    }
    return chunks
  }

  private static func startsBlock(_ lines: [String], at index: Int) -> Bool {
    let line = lines[index]
    if line.trimmingCharacters(in: .whitespaces).isEmpty { return true }
    if isTableStart(lines, at: index) { return true }
    if parseHeading(line) != nil { return true }
    if isHorizontalRule(line) { return true }
    if isBlockquoteLine(line) { return true }
    if parseTaskItem(line) != nil { return true }
    if parseBullet(line) != nil { return true }
    if parseOrderedItem(line) != nil { return true }
    return false
  }

  private static func parseHeading(_ line: String) -> (level: Int, text: String)? {
    let trimmed = stripLeadingSpaces(line)
    var level = 0
    var cursor = trimmed.startIndex
    while cursor < trimmed.endIndex, trimmed[cursor] == "#" {
      level += 1
      cursor = trimmed.index(after: cursor)
    }
    guard (1...6).contains(level) else { return nil }
    guard cursor < trimmed.endIndex, trimmed[cursor] == " " || trimmed[cursor] == "\t" else {
      return nil
    }
    var content = trimmed[cursor...].trimmingCharacters(in: .whitespaces)
    if content.hasSuffix("#") {
      let withoutTrailingHashes = content.reversed().drop(while: { $0 == "#" })
      if let prev = withoutTrailingHashes.first, prev == " " || prev == "\t" {
        content = String(withoutTrailingHashes.reversed()).trimmingCharacters(in: .whitespaces)
      }
    }
    guard !content.isEmpty else { return nil }
    return (level, content)
  }

  private static func isHorizontalRule(_ line: String) -> Bool {
    let trimmed = stripLeadingSpaces(line).trimmingCharacters(in: .whitespaces)
    guard let marker = trimmed.first, marker == "-" || marker == "*" || marker == "_" else {
      return false
    }
    var count = 0
    for ch in trimmed {
      if ch == marker {
        count += 1
      } else if ch != " " && ch != "\t" {
        return false
      }
    }
    return count >= 3
  }

  private static func isBlockquoteLine(_ line: String) -> Bool {
    stripLeadingSpaces(line).hasPrefix(">")
  }

  private static func stripBlockquotePrefix(_ line: String) -> String {
    let trimmed = stripLeadingSpaces(line)
    guard trimmed.hasPrefix(">") else { return line }
    var rest = trimmed.dropFirst()
    if rest.first == " " {
      rest = rest.dropFirst()
    }
    return String(rest)
  }

  private static func parseTaskItem(_ line: String) -> (checked: Bool, text: String)? {
    let trimmed = line.drop(while: { $0 == " " || $0 == "\t" })
    guard let marker = trimmed.first, marker == "-" || marker == "*" || marker == "+" else {
      return nil
    }
    let afterMarker = trimmed.dropFirst()
    guard afterMarker.first == " " || afterMarker.first == "\t" else { return nil }
    let box = afterMarker.drop(while: { $0 == " " || $0 == "\t" })
    guard box.hasPrefix("[") else { return nil }
    let chars = box.prefix(4)
    if chars.hasPrefix("[x]") || chars.hasPrefix("[X]") {
      let rest = box.dropFirst(3)
      guard rest.isEmpty || rest.first == " " || rest.first == "\t" else { return nil }
      return (true, rest.trimmingCharacters(in: .whitespaces))
    }
    if chars.hasPrefix("[ ]") {
      let rest = box.dropFirst(3)
      guard rest.isEmpty || rest.first == " " || rest.first == "\t" else { return nil }
      return (false, rest.trimmingCharacters(in: .whitespaces))
    }
    return nil
  }

  private static func parseBullet(_ line: String) -> String? {
    let trimmed = line.drop(while: { $0 == " " || $0 == "\t" })
    guard let marker = trimmed.first, marker == "-" || marker == "*" || marker == "+" else {
      return nil
    }
    let rest = trimmed.dropFirst()
    guard rest.first == " " || rest.first == "\t" else { return nil }
    return rest.trimmingCharacters(in: .whitespaces)
  }

  private static func parseOrderedItem(_ line: String) -> (marker: String, text: String)? {
    let trimmed = line.drop(while: { $0 == " " || $0 == "\t" })
    var cursor = trimmed.startIndex
    var digitsCount = 0
    while cursor < trimmed.endIndex, trimmed[cursor].isASCII, trimmed[cursor].isNumber {
      digitsCount += 1
      cursor = trimmed.index(after: cursor)
    }
    guard (1...9).contains(digitsCount), cursor < trimmed.endIndex else { return nil }
    let delimiter = trimmed[cursor]
    guard delimiter == "." || delimiter == ")" else { return nil }
    let afterDelimiter = trimmed.index(after: cursor)
    guard afterDelimiter < trimmed.endIndex,
      trimmed[afterDelimiter] == " " || trimmed[afterDelimiter] == "\t"
    else { return nil }
    let marker = String(trimmed[trimmed.startIndex...cursor])
    let text = trimmed[afterDelimiter...].trimmingCharacters(in: .whitespaces)
    return (marker, text)
  }

  private static func isTableStart(_ lines: [String], at index: Int) -> Bool {
    guard index + 1 < lines.count else { return false }
    let header = lines[index].trimmingCharacters(in: .whitespaces)
    let separator = lines[index + 1].trimmingCharacters(in: .whitespaces)
    guard header.hasPrefix("|"), separator.hasPrefix("|") || separator.contains("|") else {
      return false
    }
    guard separator.contains("-") else { return false }
    return separator.allSatisfy { $0 == "|" || $0 == "-" || $0 == ":" || $0 == " " || $0 == "\t" }
  }

  private static func cells(_ line: String) -> [String] {
    var parts = line.split(separator: "|", omittingEmptySubsequences: false)
      .map { $0.trimmingCharacters(in: .whitespaces) }
    if parts.first?.isEmpty == true { parts.removeFirst() }
    if parts.last?.isEmpty == true { parts.removeLast() }
    return parts
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      ForEach(Array(MarkdownLite.splitBlocks(text).enumerated()), id: \.offset) { _, block in
        switch block {
        case .code(let language, let codeBody, _):
          CodeBlock(text: codeBody, language: language)
        case .prose(let prose):
          markdownBlock(prose)
        }
      }
    }
  }

  @ViewBuilder
  private func markdownBlock(_ block: String) -> some View {
    let lines = block.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
    VStack(alignment: .leading, spacing: bodyFontSize < 14 ? 5 : 6) {
      ForEach(Array(MarkdownLite.chunks(lines).enumerated()), id: \.offset) { offset, chunk in
        chunkView(chunk, offset: offset)
      }
    }
  }

  @ViewBuilder
  private func chunkView(_ chunk: MarkdownChunk, offset: Int) -> some View {
    switch chunk {
    case .heading(let level, let headingText):
      let size = headingFontSize(for: level)
      inline(headingText, size: size, weight: .semibold)
        .padding(.top, offset > 0 ? headingTopPadding(for: level) : 0)
        .frame(maxWidth: .infinity, alignment: .leading)
    case .bullet(let bulletText):
      HStack(alignment: .firstTextBaseline, spacing: 8) {
        Text("•")
          .foregroundStyle(palette.textMuted)
        inline(bulletText, size: bodyFontSize)
          .lineSpacing(1.5)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      .font(ConsoleFont.sans(bodyFontSize))
    case .orderedItem(let marker, let itemText):
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Text(marker)
          .font(ConsoleFont.sans(bodyFontSize).monospacedDigit())
          .foregroundStyle(palette.textMuted)
        inline(itemText, size: bodyFontSize)
          .lineSpacing(1.5)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      .font(ConsoleFont.sans(bodyFontSize))
    case .taskItem(let checked, let itemText):
      HStack(alignment: .firstTextBaseline, spacing: 7) {
        Image(systemName: checked ? "checkmark.square.fill" : "square")
          .font(.system(size: max(11, bodyFontSize - 1.5), weight: .regular))
          .foregroundStyle(checked ? palette.success : palette.textMuted.opacity(0.75))
        inline(itemText, size: bodyFontSize)
          .strikethrough(checked, color: palette.textMuted.opacity(0.55))
          .foregroundStyle(checked ? palette.textMuted : palette.text)
          .lineSpacing(1.5)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      .font(ConsoleFont.sans(bodyFontSize))
    case .blockquote(let quoteText):
      blockquoteView(quoteText)
    case .horizontalRule:
      Rectangle()
        .fill(palette.hairline)
        .frame(height: 1)
        .padding(.vertical, 2)
    case .table(let rows):
      markdownTable(rows)
    case .paragraph(let paragraphText):
      inline(paragraphText, size: bodyFontSize)
        .font(ConsoleFont.sans(bodyFontSize))
        .lineSpacing(1.5)
        .padding(.top, offset > 0 && isStandaloneBoldHeading(paragraphText) ? 4 : 0)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
  }

  private func blockquoteView(_ quoteText: String) -> some View {
    let lines = quoteText.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
    let innerChunks = MarkdownLite.chunks(lines)
    return VStack(alignment: .leading, spacing: 4) {
      ForEach(Array(innerChunks.enumerated()), id: \.offset) { _, inner in
        switch inner {
        case .heading(let level, let text):
          inline(text, size: headingFontSize(for: max(level, 3)), weight: .semibold)
            .foregroundStyle(palette.textMuted)
        case .bullet(let text):
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text("•")
            inline(text, size: bodyFontSize)
          }
          .foregroundStyle(palette.textMuted)
        case .orderedItem(let marker, let text):
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(marker).monospacedDigit()
            inline(text, size: bodyFontSize)
          }
          .foregroundStyle(palette.textMuted)
        case .taskItem(let checked, let text):
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Image(systemName: checked ? "checkmark.square.fill" : "square")
              .font(.system(size: max(11, bodyFontSize - 1.5)))
            inline(text, size: bodyFontSize)
          }
          .foregroundStyle(palette.textMuted)
        case .blockquote(let nested):
          inline(nested.replacingOccurrences(of: "\n", with: " "), size: bodyFontSize)
            .foregroundStyle(palette.textMuted)
        case .paragraph(let text):
          inline(text, size: bodyFontSize)
            .foregroundStyle(palette.textMuted)
            .lineSpacing(1.5)
        case .horizontalRule:
          Rectangle().fill(palette.hairline).frame(height: 1)
        case .table(let rows):
          markdownTable(rows)
        }
      }
    }
    .font(ConsoleFont.sans(bodyFontSize))
    .padding(.leading, 10)
    .padding(.vertical, 2)
    .frame(maxWidth: .infinity, alignment: .leading)
    .overlay(alignment: .leading) {
      Rectangle()
        .fill(palette.hairlineStrong)
        .frame(width: 2.5)
    }
  }

  private func headingFontSize(for level: Int) -> CGFloat {
    switch level {
    case 1: return bodyFontSize + 5
    case 2: return bodyFontSize + 3
    case 3: return bodyFontSize + 1.5
    default: return bodyFontSize
    }
  }

  private func headingTopPadding(for level: Int) -> CGFloat {
    switch level {
    case 1: return 8
    case 2: return 6
    case 3: return 4
    default: return 3
    }
  }

  private func isStandaloneBoldHeading(_ text: String) -> Bool {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard trimmed.count > 4, trimmed.hasPrefix("**"), trimmed.hasSuffix("**") else { return false }
    let inner = trimmed.dropFirst(2).dropLast(2)
    return !inner.contains("**") && !inner.contains("\n")
  }

  private func inline(_ text: String, size: CGFloat = 13, weight: Font.Weight = .regular) -> Text {
    Text(inlineAttributed(text, size: size, weight: weight))
  }

  private func inlineAttributed(_ text: String, size: CGFloat, weight: Font.Weight = .regular) -> AttributedString {
    var result = (try? AttributedString(
      markdown: text,
      options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)
    )) ?? AttributedString(text)
    for run in result.runs {
      let range = run.range
      if let intent = run.inlinePresentationIntent {
        if intent.contains(.code) {
          result[range].font = ConsoleFont.mono(max(11, size - 1), weight: weight == .regular ? .regular : .medium)
          result[range].backgroundColor = palette.codeSlab
        } else if intent.contains(.stronglyEmphasized) && intent.contains(.emphasized) {
          result[range].font = ConsoleFont.sans(size, weight: .semibold).italic()
        } else if intent.contains(.stronglyEmphasized) {
          result[range].font = ConsoleFont.sans(size, weight: .semibold)
        } else if intent.contains(.emphasized) {
          result[range].font = ConsoleFont.sans(size, weight: weight).italic()
        } else if weight != .regular {
          result[range].font = ConsoleFont.sans(size, weight: weight)
        }
      } else if weight != .regular {
        result[range].font = ConsoleFont.sans(size, weight: weight)
      }
      if run.link != nil {
        result[range].foregroundColor = palette.ember
        result[range].underlineStyle = Text.LineStyle.single
      }
    }
    return result
  }

  private func isCommandTable(_ rows: [[String]]) -> Bool {
    guard let header = rows.first, header.count == 3 else { return false }
    let first = header[0].lowercased()
    let second = header[1].lowercased()
    return first == "step" && (second == "tool" || second == "command")
  }

  private func markdownTable(_ rows: [[String]]) -> some View {
    let commandStyle = isCommandTable(rows)
    let columnCount = rows.map(\.count).max() ?? 0
    return Group {
      if commandStyle {
        commandTableContent(rows)
      } else if compact && columnCount <= 3 {
        compactCardTable(rows)
      } else if columnCount >= 4 {
        HorizontalScrollTable {
          standardTableContent(rows, columnCount: columnCount)
        }
      } else {
        standardTableContent(rows, columnCount: columnCount)
      }
    }
  }

  private func compactCardTable(_ rows: [[String]]) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      ForEach(Array(rows.dropFirst().enumerated()), id: \.offset) { _, row in
        VStack(alignment: .leading, spacing: 2) {
          if let first = row[safe: 0], !first.isEmpty {
            inline(first)
              .font(ConsoleFont.sans(13, weight: .semibold))
              .frame(maxWidth: .infinity, alignment: .leading)
          }
          ForEach(Array(row.dropFirst().enumerated()), id: \.offset) { _, cell in
            if !cell.isEmpty {
              inline(cell)
                .font(ConsoleFont.sans(13))
                .foregroundStyle(palette.textMuted)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
          }
        }
        Rectangle().fill(palette.hairline).frame(height: 1)
      }
    }
  }

  private func standardTableContent(_ rows: [[String]], columnCount: Int) -> some View {
    let wide = columnCount >= 4
    let spacing: CGFloat = wide ? 8 : 12
    return VStack(alignment: .leading, spacing: 6) {
      if let header = rows.first {
        HStack(alignment: .firstTextBaseline, spacing: spacing) {
          ForEach(0..<columnCount, id: \.self) { col in
            inline(header[safe: col] ?? "", size: 12, weight: .semibold)
              .foregroundStyle(palette.textMuted)
              .frame(minWidth: wide ? 76 : nil, maxWidth: col == 0 ? 180 : .infinity, alignment: .leading)
          }
        }
        Rectangle().fill(palette.hairlineStrong).frame(height: 1)
      }
      ForEach(Array(rows.dropFirst().enumerated()), id: \.offset) { _, row in
        HStack(alignment: .firstTextBaseline, spacing: spacing) {
          ForEach(0..<columnCount, id: \.self) { col in
            inline(row[safe: col] ?? "", size: 13, weight: col == 0 ? .medium : .regular)
              .frame(minWidth: wide ? 76 : nil, maxWidth: col == 0 ? 180 : .infinity, alignment: .leading)
          }
        }
        Rectangle().fill(palette.hairline).frame(height: 1)
      }
    }
    .frame(minWidth: wide ? CGFloat(columnCount) * 84 : nil, alignment: .leading)
  }

  private func commandTableContent(_ rows: [[String]]) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      if !compact, let header = rows.first {
        HStack(spacing: 12) {
          Text(header[safe: 0] ?? "").frame(width: 64, alignment: .leading)
          Text(header[safe: 1] ?? "").frame(maxWidth: .infinity, alignment: .leading)
          Text(header[safe: 2] ?? "").frame(width: 88, alignment: .trailing)
        }
        .font(ConsoleFont.mono(10, weight: .medium))
        .foregroundStyle(palette.textMuted)
        Rectangle().fill(palette.hairline).frame(height: 1)
      }
      ForEach(Array(rows.dropFirst().enumerated()), id: \.offset) { _, row in
        if compact {
          VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
              Text(row[safe: 0] ?? "")
                .font(ConsoleFont.sans(11, weight: .medium))
                .foregroundStyle(palette.textMuted)
              Spacer()
              if let result = row[safe: 2], !result.isEmpty {
                Text(result)
                  .font(ConsoleFont.sans(11))
                  .foregroundStyle(palette.textMuted)
              }
            }
            Text((row[safe: 1] ?? "").replacingOccurrences(of: "`", with: ""))
              .font(ConsoleFont.mono(11.5))
              .padding(.horizontal, 6)
              .padding(.vertical, 3)
              .background(palette.codeSlab)
              .clipShape(RoundedRectangle(cornerRadius: 4))
              .frame(maxWidth: .infinity, alignment: .leading)
          }
        } else {
          HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(row[safe: 0] ?? "").frame(width: 64, alignment: .leading)
            Text((row[safe: 1] ?? "").replacingOccurrences(of: "`", with: ""))
              .font(ConsoleFont.mono(12))
              .padding(.horizontal, 6)
              .padding(.vertical, 2)
              .background(palette.codeSlab)
              .clipShape(RoundedRectangle(cornerRadius: 4))
              .frame(maxWidth: .infinity, alignment: .leading)
            Text(row[safe: 2] ?? "")
              .frame(width: 88, alignment: .trailing)
              .foregroundStyle(palette.textMuted)
          }
          .font(ConsoleFont.sans(12))
        }
        Rectangle().fill(palette.hairline).frame(height: 1)
      }
    }
  }
}

struct CodeBlock: View {
  let text: String
  var language: String = ""
  @Environment(\.consolePalette) private var palette

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack {
        if !language.isEmpty {
          Text(language)
            .font(ConsoleFont.mono(11, weight: .medium))
            .foregroundStyle(palette.textMuted)
        }
        Spacer()
        Button {
          copyText(text)
        } label: {
          Image(systemName: "doc.on.doc")
            .font(.system(size: 11))
            .foregroundStyle(palette.textMuted)
            .padding(2)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Copy code")
        .help("Copy code")
      }
      .padding(8)
      ScrollView(.horizontal, showsIndicators: false) {
        Text(text)
          .font(ConsoleFont.mono(12))
          .textSelection(.enabled)
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, 12)
          .padding(.bottom, 10)
      }
    }
    .background(palette.codeSlab)
    .clipShape(RoundedRectangle(cornerRadius: 10))
  }
}

private struct HorizontalScrollTable<Content: View>: View {
  let content: Content
  @State private var viewportWidth: CGFloat = 0
  @State private var contentWidth: CGFloat = 0

  init(@ViewBuilder content: () -> Content) {
    self.content = content()
  }

  private var overflows: Bool {
    viewportWidth > 0 && contentWidth > viewportWidth + 1
  }

  var body: some View {
    ScrollView(.horizontal) {
      content
        .onGeometryChange(for: CGFloat.self) { proxy in
          proxy.size.width
        } action: { width in
          if abs(width - contentWidth) > 1 { contentWidth = width }
        }
        .padding(.trailing, overflows ? 18 : 0)
    }
    .scrollIndicators(.automatic)
    .onGeometryChange(for: CGFloat.self) { proxy in
      proxy.size.width
    } action: { width in
      if abs(width - viewportWidth) > 1 { viewportWidth = width }
    }
    .mask {
      if overflows {
        HStack(spacing: 0) {
          Color.black
          LinearGradient(
            colors: [.black, .clear],
            startPoint: .leading,
            endPoint: .trailing
          )
          .frame(width: 18)
        }
      } else {
        Color.black
      }
    }
  }
}
