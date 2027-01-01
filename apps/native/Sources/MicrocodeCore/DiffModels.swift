import Foundation

public enum DiffLayout: String, Equatable, Sendable, CaseIterable {
  case stacked
  case split
}

public enum DiffScope: String, Equatable, Sendable {
  case branch
  case workingTree
}

public struct GitWorkingFile: Equatable, Sendable, Hashable {
  public var path: String
  public var insertions: Int
  public var deletions: Int
}

public struct GitStatusSnapshot: Equatable, Sendable {
  public var isRepo: Bool
  public var refName: String?
  public var baseRef: String?
  public var hasWorkingTreeChanges: Bool
  public var files: [GitWorkingFile]
  public var pullRequestTitle: String?
  public var pullRequestNumber: Int?
  public var branchInsertions: Int
  public var branchDeletions: Int

  public static let empty = GitStatusSnapshot(
    isRepo: false,
    refName: nil,
    baseRef: nil,
    hasWorkingTreeChanges: false,
    files: [],
    pullRequestTitle: nil,
    pullRequestNumber: nil,
    branchInsertions: 0,
    branchDeletions: 0
  )

  public static func decode(_ value: Any) -> GitStatusSnapshot {
    let object = unwrap(value)
    let branch = JSONDictionary.dict(object, "branchChanges")
    let working = JSONDictionary.dict(object, "workingTree")
    let pr = JSONDictionary.dict(object, "pr")
    let files = (JSONDictionary.array(working ?? [:], "files") ?? []).compactMap { item -> GitWorkingFile? in
      guard let row = item as? [String: Any], let path = JSONDictionary.string(row, "path") else { return nil }
      return GitWorkingFile(
        path: path,
        insertions: JSONDictionary.int(row, "insertions") ?? 0,
        deletions: JSONDictionary.int(row, "deletions") ?? 0
      )
    }
    return GitStatusSnapshot(
      isRepo: JSONDictionary.bool(object, "isRepo") ?? false,
      refName: JSONDictionary.string(object, "refName"),
      baseRef: branch.flatMap { JSONDictionary.string($0, "baseRef") },
      hasWorkingTreeChanges: JSONDictionary.bool(object, "hasWorkingTreeChanges") ?? false,
      files: files,
      pullRequestTitle: pr.flatMap { JSONDictionary.string($0, "title") },
      pullRequestNumber: pr.flatMap { JSONDictionary.int($0, "number") },
      branchInsertions: JSONDictionary.int(branch ?? [:], "insertions") ?? 0,
      branchDeletions: JSONDictionary.int(branch ?? [:], "deletions") ?? 0
    )
  }

  private static func unwrap(_ value: Any) -> [String: Any] {
    if let object = value as? [String: Any] {
      if let nested = JSONDictionary.dict(object, "status") { return nested }
      if let nested = JSONDictionary.dict(object, "local") { return nested }
      return object
    }
    return [:]
  }
}

public enum DiffLineKind: String, Equatable, Sendable {
  case context
  case addition
  case deletion
}

public struct DiffLine: Equatable, Sendable, Hashable {
  public var kind: DiffLineKind
  public var oldNumber: Int?
  public var newNumber: Int?
  public var text: String
}

public struct DiffHunk: Equatable, Sendable, Hashable {
  public var header: String
  public var lines: [DiffLine]
}

public struct DiffFile: Identifiable, Equatable, Sendable, Hashable {
  public var id: String { path }
  public var path: String
  public var previousPath: String?
  public var additions: Int
  public var deletions: Int
  public var hunks: [DiffHunk]
}

public struct DiffPreview: Equatable, Sendable {
  public var title: String
  public var baseRef: String?
  public var headRef: String?
  public var files: [DiffFile]
  public var rawDiff: String

  public var isEmpty: Bool {
    files.isEmpty && rawDiff.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  public static let empty = DiffPreview(title: "Changes", baseRef: nil, headRef: nil, files: [], rawDiff: "")
}

public enum DiffDecoder {
  public static func preview(from value: Any, preferredKind: String? = nil) -> DiffPreview {
    let object = value as? [String: Any] ?? [:]
    let sources = JSONDictionary.array(object, "sources") ?? []
    let rows = sources.compactMap { $0 as? [String: Any] }
    let chosen =
      rows.first(where: { JSONDictionary.string($0, "kind") == preferredKind })
      ?? rows.first
    guard let source = chosen else {
      if let diff = JSONDictionary.string(object, "diff") {
        return DiffPreview(
          title: "Changes",
          baseRef: nil,
          headRef: nil,
          files: parseUnifiedDiff(diff),
          rawDiff: diff
        )
      }
      return .empty
    }
    let diff = JSONDictionary.string(source, "diff") ?? ""
    var files = parseUnifiedDiff(diff)
    if files.isEmpty, let stats = JSONDictionary.array(source, "files") {
      files = stats.compactMap { item in
        guard let row = item as? [String: Any], let path = JSONDictionary.string(row, "path") else { return nil }
        return DiffFile(
          path: path,
          previousPath: JSONDictionary.string(row, "previousPath"),
          additions: JSONDictionary.int(row, "additions") ?? 0,
          deletions: JSONDictionary.int(row, "deletions") ?? 0,
          hunks: []
        )
      }
    }
    return DiffPreview(
      title: JSONDictionary.string(source, "title") ?? "Changes",
      baseRef: JSONDictionary.string(source, "baseRef"),
      headRef: JSONDictionary.string(source, "headRef"),
      files: files,
      rawDiff: diff
    )
  }

  public static func parseUnifiedDiff(_ diff: String) -> [DiffFile] {
    var files: [DiffFile] = []
    var current: DiffFile?
    var hunk: DiffHunk?
    var oldPath: String?
    var newPath: String?
    var renameFrom: String?
    var oldNumber = 0
    var newNumber = 0

    func flushHunk() {
      if let hunk, var file = current {
        file.hunks.append(hunk)
        current = file
      }
      hunk = nil
    }

    func flushFile() {
      flushHunk()
      if var file = current {
        let candidateOld = renameFrom ?? oldPath
        if let candidateOld,
          candidateOld != "/dev/null",
          newPath != "/dev/null",
          candidateOld != file.path
        {
          file.previousPath = candidateOld
        } else {
          file.previousPath = nil
        }
        files.append(file)
      }
      current = nil
      oldPath = nil
      newPath = nil
      renameFrom = nil
    }

    for raw in diff.split(separator: "\n", omittingEmptySubsequences: false) {
      let line = String(raw)
      if line.hasPrefix("diff --git ") {
        flushFile()
        let paths = gitPaths(from: line)
        let path = paths.newPath ?? paths.oldPath ?? "file"
        oldPath = paths.oldPath
        newPath = paths.newPath
        current = DiffFile(path: path, previousPath: nil, additions: 0, deletions: 0, hunks: [])
        continue
      }
      if line.hasPrefix("rename from ") {
        let from = String(line.dropFirst("rename from ".count))
        renameFrom = from
        if current == nil {
          current = DiffFile(path: from, previousPath: nil, additions: 0, deletions: 0, hunks: [])
        }
        continue
      }
      if line.hasPrefix("rename to ") {
        let to = String(line.dropFirst("rename to ".count))
        newPath = to
        if current == nil {
          current = DiffFile(path: to, previousPath: nil, additions: 0, deletions: 0, hunks: [])
        } else {
          current?.path = to
        }
        continue
      }
      if line.hasPrefix("--- ") {
        let path = stripDiffPath(String(line.dropFirst(4)))
        oldPath = path == "/dev/null" ? nil : path
        if current == nil, let oldPath {
          current = DiffFile(path: oldPath, previousPath: nil, additions: 0, deletions: 0, hunks: [])
        }
        continue
      }
      if line.hasPrefix("+++ ") {
        let path = stripDiffPath(String(line.dropFirst(4)))
        newPath = path
        if path != "/dev/null" {
          if current == nil {
            current = DiffFile(path: path, previousPath: nil, additions: 0, deletions: 0, hunks: [])
          } else {
            current?.path = path
          }
        }
        continue
      }
      if line.hasPrefix("@@") {
        flushHunk()
        let ranges = parseHunkHeader(line)
        oldNumber = ranges.oldStart
        newNumber = ranges.newStart
        hunk = DiffHunk(header: line, lines: [])
        continue
      }
      guard hunk != nil else { continue }
      if line.hasPrefix("+") && !line.hasPrefix("+++") {
        hunk?.lines.append(DiffLine(kind: .addition, oldNumber: nil, newNumber: newNumber, text: String(line.dropFirst())))
        newNumber += 1
        current?.additions += 1
      } else if line.hasPrefix("-") && !line.hasPrefix("---") {
        hunk?.lines.append(DiffLine(kind: .deletion, oldNumber: oldNumber, newNumber: nil, text: String(line.dropFirst())))
        oldNumber += 1
        current?.deletions += 1
      } else if line.hasPrefix("\\") {
        continue
      } else {
        let text = line.hasPrefix(" ") ? String(line.dropFirst()) : line
        hunk?.lines.append(DiffLine(kind: .context, oldNumber: oldNumber, newNumber: newNumber, text: text))
        oldNumber += 1
        newNumber += 1
      }
    }
    flushFile()
    return files
  }

  private static func gitPaths(from header: String) -> (oldPath: String?, newPath: String?) {
    let parts = header.split(separator: " ")
    guard parts.count >= 4 else { return (nil, nil) }
    return (stripDiffPath(String(parts[2])), stripDiffPath(String(parts[3])))
  }

  private static func stripDiffPath(_ path: String) -> String {
    if path.hasPrefix("b/") || path.hasPrefix("a/") {
      return String(path.dropFirst(2))
    }
    return path
  }

  private static func parseHunkHeader(_ header: String) -> (oldStart: Int, newStart: Int) {
    // @@ -12,3 +14,4 @@
    let pieces = header.split(separator: " ")
    var oldStart = 1
    var newStart = 1
    for piece in pieces {
      if piece.hasPrefix("-") {
        oldStart = Int(piece.dropFirst().split(separator: ",").first ?? "1") ?? 1
      } else if piece.hasPrefix("+") {
        newStart = Int(piece.dropFirst().split(separator: ",").first ?? "1") ?? 1
      }
    }
    return (oldStart, newStart)
  }
}
