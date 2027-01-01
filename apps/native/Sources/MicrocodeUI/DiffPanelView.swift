import MicrocodeCore
import SwiftUI

public struct DiffPanelView: View {
  private static let splitMinimumWidth: CGFloat = 520
  private static let unwrappedRowHeight: CGFloat = 19

  @Bindable var client: MicrocodeClient
  @Environment(\.consolePalette) private var palette
  @Environment(\.colorScheme) private var colorScheme
  @State private var panelWidth: CGFloat = 0
  @State private var scopeHovered = false
  @State private var collapsedFiles: Set<String> = []
  @State private var gitBusy = false
  @State private var gitBanner: String?
  @State private var gitError: String?
  @State private var showCommitSheet = false
  @State private var commitMessage = ""
  @State private var commitAndPush = false
  @State private var showBranchSheet = false
  @State private var branches: [String] = []
  @State private var newBranchName = ""

  public init(client: MicrocodeClient) {
    self.client = client
  }

  private var isDark: Bool {
    colorScheme == .dark
  }

  private var isNarrowForSplit: Bool {
    panelWidth > 0 && panelWidth < Self.splitMinimumWidth
  }

  private var effectiveSplit: Bool {
    client.diffLayout == .split && !isNarrowForSplit
  }

  private var additionColor: Color {
    isDark ? Color(hex: 0x6DB866) : Color(hex: 0x3F7A3A)
  }

  private var deletionColor: Color {
    isDark ? palette.ember : Color(hex: 0xB54D24)
  }

  private var scopeBinding: Binding<DiffScope> {
    Binding(
      get: { client.diffScope },
      set: { next in
        guard next != client.diffScope else { return }
        Task { await client.setDiffScope(next) }
      }
    )
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      toolbar
      if let gitBanner {
        HStack(spacing: 6) {
          Image(systemName: "checkmark.circle.fill")
            .font(.system(size: 11))
            .foregroundStyle(palette.success)
          Text(gitBanner)
            .font(ConsoleFont.sans(12))
            .foregroundStyle(palette.success)
          Spacer()
          Button { self.gitBanner = nil } label: {
            Image(systemName: "xmark").font(.system(size: 10)).foregroundStyle(palette.textMuted)
          }
          .buttonStyle(.plain)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .background(palette.success.opacity(0.08))
      } else if let gitError {
        HStack(spacing: 6) {
          Image(systemName: "exclamationmark.triangle.fill")
            .font(.system(size: 11))
            .foregroundStyle(palette.ember)
          Text(gitError)
            .font(ConsoleFont.sans(12))
            .foregroundStyle(palette.ember)
            .lineLimit(2)
          Spacer()
          Button { self.gitError = nil } label: {
            Image(systemName: "xmark").font(.system(size: 10)).foregroundStyle(palette.textMuted)
          }
          .buttonStyle(.plain)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .background(palette.ember.opacity(0.08))
      }
      Rectangle().fill(palette.hairline).frame(height: 1)
      if client.workspaceCwd() == nil {
        emptyState(icon: "folder", title: SurfaceCopy.needsProject, detail: nil)
      } else if !client.gitStatus.isRepo && !client.gitStatusText.isEmpty {
        emptyState(icon: "arrow.triangle.branch", title: SurfaceCopy.needsGit, detail: nil)
      } else if client.diffRefreshing && client.diffPreview.isEmpty {
        loadingState
      } else if let error = client.diffError {
        errorState(error)
      } else if client.diffPreview.isEmpty {
        emptyState(
          icon: "plusminus",
          title: SurfaceCopy.diffEmpty,
          detail: client.diffScope == .branch
            ? "No changes between \(client.comparisonHeadRef) and \(client.comparisonBaseRef)."
            : "No uncommitted changes in this checkout."
        )
      } else {
        files
      }
    }
    .background(palette.canvas)
    .background(
      GeometryReader { proxy in
        Color.clear
          .onChange(of: proxy.size.width, initial: true) { _, width in
            if abs(panelWidth - width) > 0.5 {
              panelWidth = width
            }
          }
      }
    )
    .task(id: client.selectedThreadId) {
      await client.refreshDiff()
    }
    .onChange(of: client.selectedThreadId) { _, _ in
      collapsedFiles.removeAll()
    }
  }

  private var scopeTitle: String {
    client.diffScope == .branch ? "Changes" : "Uncommitted"
  }

  private var scopePicker: some View {
    Picker("Diff scope", selection: scopeBinding) {
      Text("Changes").tag(DiffScope.branch)
      Text("Uncommitted").tag(DiffScope.workingTree)
    }
    .pickerStyle(.inline)
    .labelsHidden()
  }

  private var toolbar: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 6) {
        #if os(macOS)
        Menu {
          scopePicker
        } label: {
          Text(scopeTitle)
            .font(ConsoleFont.sans(12, weight: .medium))
            .foregroundStyle(palette.text)
            .lineLimit(1)
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .padding(.leading, 8)
        .padding(.trailing, 22)
        .padding(.vertical, 4)
        .overlay(alignment: .trailing) {
          Image(systemName: "chevron.down")
            .font(.system(size: 8.5, weight: .semibold))
            .foregroundStyle(palette.textMuted)
            .padding(.trailing, 8)
            .allowsHitTesting(false)
        }
        .background(scopeHovered ? palette.sidebarRowSelected.opacity(0.6) : palette.surface)
        .clipShape(RoundedRectangle(cornerRadius: 6))
        .overlay(RoundedRectangle(cornerRadius: 6).stroke(palette.hairlineStrong, lineWidth: 1))
        .fixedSize()
        .onHover { scopeHovered = $0 }
        #else
        Menu {
          scopePicker
        } label: {
          HStack(spacing: 5) {
            Text(scopeTitle)
              .lineLimit(1)
            Image(systemName: "chevron.down")
              .font(.system(size: 8.5, weight: .semibold))
              .foregroundStyle(palette.textMuted)
          }
          .font(ConsoleFont.sans(12, weight: .medium))
          .foregroundStyle(palette.text)
          .padding(.horizontal, 8)
          .padding(.vertical, 4)
          .background(scopeHovered ? palette.sidebarRowSelected.opacity(0.6) : palette.surface)
          .clipShape(RoundedRectangle(cornerRadius: 6))
          .overlay(RoundedRectangle(cornerRadius: 6).stroke(palette.hairlineStrong, lineWidth: 1))
        }
        .fixedSize()
        #endif
        Spacer(minLength: 6)
        HStack(spacing: 2) {
          DiffToolbarIconButton(
            systemImage: "arrow.clockwise",
            active: false,
            loading: client.diffRefreshing || gitBusy,
            help: "Refresh diff"
          ) {
            Task { await client.refreshDiff() }
          }
          toolbarDivider
          Menu {
            Button {
              commitAndPush = false
              showCommitSheet = true
            } label: {
              Label("Commit…", systemImage: "checkmark.circle")
            }
            Button {
              commitAndPush = true
              showCommitSheet = true
            } label: {
              Label("Commit & push…", systemImage: "arrow.up.circle")
            }
            Button {
              Task { await runGit { try await client.runGitStackedAction("push"); return "Pushed." } }
            } label: {
              Label("Push", systemImage: "arrow.up")
            }
            Button {
              Task { await runGit { try await client.gitPull(); return "Pulled latest." } }
            } label: {
              Label("Pull", systemImage: "arrow.down")
            }
            Button {
              Task { await runGit { try await client.runGitStackedAction("commit_push_pr"); return "Created PR." } }
            } label: {
              Label("Create PR", systemImage: "arrow.triangle.pull")
            }
            Divider()
            Button {
              Task {
                showBranchSheet = true
                branches = (try? await client.listBranches()) ?? []
              }
            } label: {
              Label("Branches…", systemImage: "arrow.triangle.branch")
            }
          } label: {
            Image(systemName: "ellipsis.circle")
              .font(.system(size: 13))
              .foregroundStyle(palette.textMuted)
              .frame(width: 24, height: 24)
              .contentShape(Rectangle())
          }
          #if os(macOS)
          .menuStyle(.borderlessButton)
          .menuIndicator(.hidden)
          #endif
          .disabled(gitBusy || client.workspaceCwd() == nil)
          .accessibilityLabel("Git actions")
          .sheet(isPresented: $showCommitSheet) {
            gitCommitSheet
          }
          .sheet(isPresented: $showBranchSheet) {
            gitBranchSheet
          }
          toolbarDivider
          DiffToolbarIconButton(
            systemImage: "rectangle.split.1x2",
            active: client.diffLayout == .stacked || isNarrowForSplit,
            help: "Stacked diff view"
          ) {
            client.diffLayout = .stacked
          }
          DiffToolbarIconButton(
            systemImage: "rectangle.split.2x1",
            active: effectiveSplit,
            help: isNarrowForSplit ? "Split diff view (widen panel to display side by side)" : "Split diff view"
          ) {
            client.diffLayout = .split
          }
          toolbarDivider
          DiffToolbarIconButton(
            systemImage: "text.alignleft",
            active: client.diffWrap,
            help: client.diffWrap ? "Disable line wrapping" : "Enable line wrapping"
          ) {
            client.diffWrap.toggle()
          }
          DiffToolbarIconButton(
            systemImage: "paragraphsign",
            active: client.diffIgnoreWhitespace,
            help: client.diffIgnoreWhitespace ? "Show whitespace changes" : "Ignore whitespace"
          ) {
            Task { await client.setDiffIgnoreWhitespace(!client.diffIgnoreWhitespace) }
          }
        }
      }
      if client.diffScope == .branch {
        HStack(spacing: 5) {
          refChip(client.comparisonHeadRef)
          Image(systemName: "arrow.right")
            .font(.system(size: 9, weight: .semibold))
            .foregroundStyle(palette.textMuted)
          refChip(client.comparisonBaseRef)
          Spacer(minLength: 0)
        }
        .help("\(client.comparisonHeadRef) → \(client.comparisonBaseRef)")
      }
    }
    .font(ConsoleFont.sans(12))
    .foregroundStyle(palette.textMuted)
    .padding(.horizontal, 12)
    .padding(.vertical, 8)
  }

  private var toolbarDivider: some View {
    Rectangle()
      .fill(palette.hairline)
      .frame(width: 1, height: 14)
      .padding(.horizontal, 3)
  }

  private func refChip(_ ref: String) -> some View {
    Text(ref)
      .font(ConsoleFont.mono(10.5))
      .foregroundStyle(palette.textMuted)
      .lineLimit(1)
      .truncationMode(.middle)
      .padding(.horizontal, 6)
      .padding(.vertical, 2)
      .background(palette.sidebarRowSelected.opacity(0.55))
      .clipShape(RoundedRectangle(cornerRadius: 4))
  }

  private var files: some View {
    let cardWidth = max(0, panelWidth - 24)
    let contentMinWidth = max(0, cardWidth - 2)
    return ScrollView {
      LazyVStack(alignment: .leading, spacing: 10) {
        if client.diffLayout == .split && isNarrowForSplit {
          HStack(spacing: 5) {
            Image(systemName: "rectangle.split.1x2")
              .font(.system(size: 10))
            Text("Stacked to fit narrow width")
              .font(ConsoleFont.sans(11))
          }
          .foregroundStyle(palette.textMuted)
          .padding(.horizontal, 2)
        }
        if client.diffPreview.files.isEmpty {
          rawDiffCard
        } else {
          ForEach(client.diffPreview.files) { file in
            fileBlock(file, cardWidth: cardWidth, contentMinWidth: contentMinWidth)
          }
        }
      }
      .padding(.horizontal, 12)
      .padding(.vertical, 10)
    }
  }

  private var rawDiffCard: some View {
    ScrollView(.horizontal, showsIndicators: true) {
      Text(client.diffPreview.rawDiff)
        .font(ConsoleFont.mono(11))
        .foregroundStyle(palette.text)
        .textSelection(.enabled)
        .fixedSize(horizontal: true, vertical: false)
        .padding(10)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(palette.codeSlab)
    .clipShape(RoundedRectangle(cornerRadius: 8))
    .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.hairlineStrong, lineWidth: 1))
  }

  private func fileBlock(_ file: DiffFile, cardWidth: CGFloat, contentMinWidth: CGFloat) -> some View {
    let isCollapsed = collapsedFiles.contains(file.path)
    let gutterWidth = lineNumberWidth(for: file)
    return VStack(alignment: .leading, spacing: 0) {
      fileHeader(file, isCollapsed: isCollapsed)
      if !isCollapsed {
        Rectangle().fill(palette.hairline).frame(height: 1)
        if file.hunks.isEmpty {
          Text("No text changes in this file.")
            .font(ConsoleFont.sans(11.5))
            .foregroundStyle(palette.textMuted)
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
          ForEach(Array(file.hunks.enumerated()), id: \.offset) { index, hunk in
            if index > 0 {
              Rectangle().fill(palette.hairline).frame(height: 1)
            }
            Text(hunk.header)
              .font(ConsoleFont.mono(10.5))
              .foregroundStyle(palette.textMuted)
              .lineLimit(1)
              .truncationMode(.tail)
              .padding(.horizontal, 10)
              .padding(.vertical, 4)
              .frame(maxWidth: .infinity, alignment: .leading)
              .background(palette.sidebarRowSelected.opacity(isDark ? 0.65 : 0.45))
            Rectangle().fill(palette.hairline).frame(height: 1)
            if effectiveSplit {
              splitHunk(hunk, gutterWidth: gutterWidth, cardWidth: cardWidth)
            } else {
              stackedHunk(hunk, gutterWidth: gutterWidth, contentMinWidth: contentMinWidth)
            }
          }
        }
      }
    }
    .background(palette.codeSlab)
    .clipShape(RoundedRectangle(cornerRadius: 8))
    .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.hairlineStrong, lineWidth: 1))
  }

  private func fileHeader(_ file: DiffFile, isCollapsed: Bool) -> some View {
    let renamedFrom: String? = {
      guard let prev = file.previousPath, !prev.isEmpty, prev != file.path else { return nil }
      return prev
    }()
    let helpText = renamedFrom.map { "\($0) → \(file.path)" } ?? file.path
    return Button {
      if isCollapsed {
        collapsedFiles.remove(file.path)
      } else {
        collapsedFiles.insert(file.path)
      }
    } label: {
      HStack(spacing: 6) {
        Image(systemName: isCollapsed ? "chevron.right" : "chevron.down")
          .font(.system(size: 9, weight: .semibold))
          .foregroundStyle(palette.textMuted)
          .frame(width: 10)
        if let prev = renamedFrom {
          HStack(spacing: 4) {
            Text(prev)
              .foregroundStyle(palette.textMuted)
              .lineLimit(1)
              .truncationMode(.head)
            Text("→")
              .foregroundStyle(palette.textMuted.opacity(0.75))
              .fixedSize()
            Text(file.path)
              .foregroundStyle(palette.text)
              .lineLimit(1)
              .truncationMode(.middle)
          }
          .font(ConsoleFont.mono(11.5, weight: .medium))
        } else {
          Text(file.path)
            .font(ConsoleFont.mono(11.5, weight: .medium))
            .foregroundStyle(palette.text)
            .lineLimit(1)
            .truncationMode(.middle)
        }
        Spacer(minLength: 8)
        HStack(spacing: 5) {
          Text("+\(file.additions)")
            .foregroundStyle(additionColor)
          Text("-\(file.deletions)")
            .foregroundStyle(deletionColor)
        }
        .font(ConsoleFont.mono(11, weight: .medium))
        .monospacedDigit()
        .fixedSize()
      }
      .padding(.horizontal, 10)
      .padding(.vertical, 7)
      .background(palette.surface)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .help(helpText)
  }

  private func stackedHunk(_ hunk: DiffHunk, gutterWidth: CGFloat, contentMinWidth: CGFloat) -> some View {
    Group {
      if client.diffWrap {
        VStack(alignment: .leading, spacing: 0) {
          ForEach(Array(hunk.lines.enumerated()), id: \.offset) { _, line in
            stackedLine(line, gutterWidth: gutterWidth, wrap: true)
          }
        }
      } else {
        ScrollView(.horizontal, showsIndicators: true) {
          VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(hunk.lines.enumerated()), id: \.offset) { _, line in
              stackedLine(line, gutterWidth: gutterWidth, wrap: false)
            }
          }
          .frame(minWidth: contentMinWidth, alignment: .leading)
        }
      }
    }
  }

  private func stackedLine(_ line: DiffLine, gutterWidth: CGFloat, wrap: Bool) -> some View {
    HStack(alignment: .top, spacing: 6) {
      Text(line.oldNumber.map(String.init) ?? "")
        .monospacedDigit()
        .lineLimit(1)
        .frame(width: gutterWidth, alignment: .trailing)
        .foregroundStyle(palette.textMuted)
      Text(line.newNumber.map(String.init) ?? "")
        .monospacedDigit()
        .lineLimit(1)
        .frame(width: gutterWidth, alignment: .trailing)
        .foregroundStyle(palette.textMuted)
      Text(marker(line.kind))
        .frame(width: 10, alignment: .center)
        .foregroundStyle(markerColor(line.kind))
      Text(line.text.isEmpty ? " " : line.text)
        .lineLimit(wrap ? nil : 1)
        .fixedSize(horizontal: !wrap, vertical: wrap)
        .textSelection(.enabled)
        .foregroundStyle(palette.text)
        .frame(maxWidth: wrap ? .infinity : nil, alignment: .leading)
    }
    .font(ConsoleFont.mono(11))
    .padding(.horizontal, 8)
    .padding(.vertical, wrap ? 1.5 : 0)
    .frame(minHeight: wrap ? nil : Self.unwrappedRowHeight, alignment: .leading)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(background(line.kind))
  }

  private func splitHunk(_ hunk: DiffHunk, gutterWidth: CGFloat, cardWidth: CGFloat) -> some View {
    let pairs = splitPairs(hunk.lines)
    let columnMinWidth = max(0, (cardWidth - 3) / 2)
    return Group {
      if client.diffWrap {
        VStack(alignment: .leading, spacing: 0) {
          ForEach(Array(pairs.enumerated()), id: \.offset) { _, pair in
            HStack(alignment: .top, spacing: 0) {
              splitCell(
                number: pair.left?.oldNumber,
                text: pair.left?.text ?? "",
                kind: pair.left?.kind,
                isEmptySlot: pair.left == nil,
                gutterWidth: gutterWidth
              )
              Rectangle().fill(palette.hairline).frame(width: 1)
              splitCell(
                number: pair.right?.newNumber,
                text: pair.right?.text ?? "",
                kind: pair.right?.kind,
                isEmptySlot: pair.right == nil,
                gutterWidth: gutterWidth
              )
            }
            .fixedSize(horizontal: false, vertical: true)
          }
        }
      } else {
        HStack(alignment: .top, spacing: 0) {
          ScrollView(.horizontal, showsIndicators: true) {
            VStack(alignment: .leading, spacing: 0) {
              ForEach(Array(pairs.enumerated()), id: \.offset) { _, pair in
                splitUnwrappedCell(
                  number: pair.left?.oldNumber,
                  text: pair.left?.text ?? "",
                  kind: pair.left?.kind,
                  isEmptySlot: pair.left == nil,
                  gutterWidth: gutterWidth
                )
              }
            }
            .frame(minWidth: columnMinWidth, alignment: .leading)
          }
          .frame(maxWidth: .infinity)
          Rectangle().fill(palette.hairline).frame(width: 1)
          ScrollView(.horizontal, showsIndicators: true) {
            VStack(alignment: .leading, spacing: 0) {
              ForEach(Array(pairs.enumerated()), id: \.offset) { _, pair in
                splitUnwrappedCell(
                  number: pair.right?.newNumber,
                  text: pair.right?.text ?? "",
                  kind: pair.right?.kind,
                  isEmptySlot: pair.right == nil,
                  gutterWidth: gutterWidth
                )
              }
            }
            .frame(minWidth: columnMinWidth, alignment: .leading)
          }
          .frame(maxWidth: .infinity)
        }
        .fixedSize(horizontal: false, vertical: true)
      }
    }
  }

  private func splitCell(
    number: Int?,
    text: String,
    kind: DiffLineKind?,
    isEmptySlot: Bool,
    gutterWidth: CGFloat
  ) -> some View {
    HStack(alignment: .top, spacing: 6) {
      Text(number.map(String.init) ?? "")
        .monospacedDigit()
        .lineLimit(1)
        .frame(width: gutterWidth, alignment: .trailing)
        .foregroundStyle(palette.textMuted)
      Text(marker(kind))
        .frame(width: 10, alignment: .center)
        .foregroundStyle(markerColor(kind))
      Text(text.isEmpty ? " " : text)
        .lineLimit(nil)
        .fixedSize(horizontal: false, vertical: true)
        .textSelection(.enabled)
        .foregroundStyle(palette.text)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
    .font(ConsoleFont.mono(11))
    .padding(.horizontal, 8)
    .padding(.vertical, 1.5)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .background(splitBackground(kind: kind, isEmptySlot: isEmptySlot))
  }

  private func splitUnwrappedCell(
    number: Int?,
    text: String,
    kind: DiffLineKind?,
    isEmptySlot: Bool,
    gutterWidth: CGFloat
  ) -> some View {
    HStack(alignment: .center, spacing: 6) {
      Text(number.map(String.init) ?? "")
        .monospacedDigit()
        .lineLimit(1)
        .frame(width: gutterWidth, alignment: .trailing)
        .foregroundStyle(palette.textMuted)
      Text(marker(kind))
        .frame(width: 10, alignment: .center)
        .foregroundStyle(markerColor(kind))
      Text(text.isEmpty ? " " : text)
        .lineLimit(1)
        .fixedSize(horizontal: true, vertical: false)
        .textSelection(.enabled)
        .foregroundStyle(palette.text)
    }
    .font(ConsoleFont.mono(11))
    .padding(.horizontal, 8)
    .frame(height: Self.unwrappedRowHeight, alignment: .leading)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(splitBackground(kind: kind, isEmptySlot: isEmptySlot))
  }

  private func lineNumberWidth(for file: DiffFile) -> CGFloat {
    let maxLine = file.hunks.lazy
      .flatMap(\.lines)
      .reduce(0) { acc, line in
        max(acc, max(line.oldNumber ?? 0, line.newNumber ?? 0))
      }
    let digits = max(2, String(maxLine).count)
    return CGFloat(digits) * 7.5 + 4
  }

  private func splitPairs(_ lines: [DiffLine]) -> [(left: DiffLine?, right: DiffLine?)] {
    var pairs: [(DiffLine?, DiffLine?)] = []
    var index = 0
    while index < lines.count {
      let line = lines[index]
      if line.kind == .context {
        pairs.append((line, line))
        index += 1
        continue
      }
      var deletions: [DiffLine] = []
      var additions: [DiffLine] = []
      while index < lines.count, lines[index].kind == .deletion {
        deletions.append(lines[index])
        index += 1
      }
      while index < lines.count, lines[index].kind == .addition {
        additions.append(lines[index])
        index += 1
      }
      let count = max(deletions.count, additions.count)
      if count == 0 {
        index += 1
        continue
      }
      for offset in 0..<count {
        pairs.append((
          offset < deletions.count ? deletions[offset] : nil,
          offset < additions.count ? additions[offset] : nil
        ))
      }
    }
    return pairs
  }

  private func marker(_ kind: DiffLineKind?) -> String {
    switch kind {
    case .addition: return "+"
    case .deletion: return "-"
    case .context, nil: return " "
    }
  }

  private func markerColor(_ kind: DiffLineKind?) -> Color {
    switch kind {
    case .addition: return additionColor
    case .deletion: return deletionColor
    case .context, nil: return palette.textMuted
    }
  }

  private func background(_ kind: DiffLineKind) -> Color {
    let opacity = isDark ? 0.16 : 0.11
    switch kind {
    case .addition: return additionColor.opacity(opacity)
    case .deletion: return deletionColor.opacity(opacity)
    case .context: return Color.clear
    }
  }

  private func splitBackground(kind: DiffLineKind?, isEmptySlot: Bool) -> Color {
    if isEmptySlot {
      return palette.sidebarRowSelected.opacity(isDark ? 0.28 : 0.35)
    }
    return kind.map(background) ?? Color.clear
  }

  private var loadingState: some View {
    VStack(spacing: 10) {
      Spacer()
      ProgressView()
        .controlSize(.small)
      Text("Loading diff…")
        .font(ConsoleFont.sans(13))
        .foregroundStyle(palette.textMuted)
      Spacer()
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .padding(16)
  }

  private func errorState(_ message: String) -> some View {
    let detail = message.trimmingCharacters(in: .whitespacesAndNewlines)
    return VStack(spacing: 10) {
      Spacer()
      Image(systemName: "exclamationmark.triangle")
        .font(.system(size: 18))
        .foregroundStyle(deletionColor)
      Text("Couldn't load diff")
        .font(ConsoleFont.sans(13, weight: .medium))
        .foregroundStyle(palette.text)
        .multilineTextAlignment(.center)
      if !detail.isEmpty {
        Text(detail)
          .font(ConsoleFont.sans(12))
          .foregroundStyle(palette.textMuted)
          .multilineTextAlignment(.center)
          .frame(maxWidth: 300)
      }
      Button {
        Task { await client.refreshDiff() }
      } label: {
        HStack(spacing: 5) {
          Image(systemName: "arrow.clockwise")
            .font(.system(size: 11, weight: .medium))
          Text("Retry")
        }
        .font(ConsoleFont.sans(12, weight: .medium))
        .foregroundStyle(palette.text)
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .background(palette.surface)
        .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
        .overlay(
          RoundedRectangle(cornerRadius: 7, style: .continuous)
            .stroke(palette.hairlineStrong, lineWidth: 1)
        )
      }
      .buttonStyle(.plain)
      .disabled(client.diffRefreshing)
      .padding(.top, 2)
      Spacer()
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .padding(16)
  }

  private func emptyState(icon: String, title: String, detail: String?) -> some View {
    VStack(spacing: 8) {
      Spacer()
      Image(systemName: icon)
        .font(.system(size: 18))
        .foregroundStyle(palette.textMuted.opacity(0.65))
      Text(title)
        .font(ConsoleFont.sans(13, weight: .medium))
        .foregroundStyle(palette.text)
        .multilineTextAlignment(.center)
      if let detail {
        Text(detail)
          .font(ConsoleFont.sans(12))
          .foregroundStyle(palette.textMuted)
          .multilineTextAlignment(.center)
          .frame(maxWidth: 260)
      }
      Spacer()
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .padding(16)
  }

  private func runGit(_ work: @escaping () async throws -> String) async {
    gitBusy = true
    gitError = nil
    gitBanner = nil
    do {
      gitBanner = try await work()
    } catch {
      gitError = error.localizedDescription
    }
    gitBusy = false
  }

  private var gitCommitSheet: some View {
    VStack(alignment: .leading, spacing: 14) {
      HStack {
        Text(commitAndPush ? "Commit & push" : "Commit changes")
          .font(ConsoleFont.sans(16, weight: .semibold))
          .foregroundStyle(palette.text)
        Spacer()
        Button("Close") { showCommitSheet = false }
          .buttonStyle(.plain)
          .foregroundStyle(palette.textMuted)
      }
      if let gitError {
        Text(gitError)
          .font(ConsoleFont.sans(12))
          .foregroundStyle(palette.ember)
      }
      TextField("Commit message", text: $commitMessage, axis: .vertical)
        .textFieldStyle(.plain)
        .font(ConsoleFont.sans(13))
        .lineLimit(3...6)
        .padding(10)
        .background(palette.surface)
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.hairlineStrong, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 10))
      HStack {
        Spacer()
        Button(commitAndPush ? "Commit & push" : "Commit") {
          let message = commitMessage.trimmingCharacters(in: .whitespacesAndNewlines)
          guard !message.isEmpty else { return }
          let action = commitAndPush ? "commit_push" : "commit"
          Task {
            await runGit {
              try await client.runGitStackedAction(action, commitMessage: message)
              commitMessage = ""
              showCommitSheet = false
              return commitAndPush ? "Committed and pushed." : "Committed."
            }
          }
        }
        .buttonStyle(EmberButtonStyle())
        .disabled(commitMessage.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || gitBusy)
      }
    }
    .padding(18)
    .frame(minWidth: 340)
    .background(palette.canvas)
    .environment(\.consolePalette, palette)
  }

  private var gitBranchSheet: some View {
    VStack(alignment: .leading, spacing: 12) {
      HStack {
        Text("Branches")
          .font(ConsoleFont.sans(16, weight: .semibold))
          .foregroundStyle(palette.text)
        Spacer()
        Button("Close") { showBranchSheet = false }
          .buttonStyle(.plain)
          .foregroundStyle(palette.textMuted)
      }
      if let gitError {
        Text(gitError)
          .font(ConsoleFont.sans(12))
          .foregroundStyle(palette.ember)
      }
      HStack(spacing: 8) {
        TextField("New branch name…", text: $newBranchName)
          .textFieldStyle(.plain)
          .font(ConsoleFont.mono(12))
          .padding(.horizontal, 10)
          .padding(.vertical, 7)
          .background(palette.surface)
          .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.hairlineStrong, lineWidth: 1))
          .clipShape(RoundedRectangle(cornerRadius: 8))
        Button("Create") {
          let name = newBranchName.trimmingCharacters(in: .whitespacesAndNewlines)
          guard !name.isEmpty else { return }
          Task {
            await runGit {
              try await client.createBranch(name, switchTo: true)
              newBranchName = ""
              showBranchSheet = false
              return "Switched to \(name)."
            }
          }
        }
        .buttonStyle(EmberButtonStyle())
        .disabled(newBranchName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || gitBusy)
      }
      Rectangle().fill(palette.hairline).frame(height: 1)
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          ForEach(branches, id: \.self) { branch in
            Button {
              Task {
                await runGit {
                  try await client.switchBranch(branch)
                  showBranchSheet = false
                  return "Switched to \(branch)."
                }
              }
            } label: {
              HStack {
                Image(systemName: "arrow.triangle.branch")
                  .font(.system(size: 11))
                  .foregroundStyle(palette.textMuted)
                Text(branch)
                  .font(ConsoleFont.mono(12))
                  .foregroundStyle(palette.text)
                  .lineLimit(1)
                Spacer()
                if branch == client.comparisonHeadRef {
                  Image(systemName: "checkmark")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(palette.ember)
                }
              }
              .padding(.horizontal, 10)
              .padding(.vertical, 8)
              .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            Rectangle().fill(palette.hairline).frame(height: 1)
          }
        }
      }
      .frame(maxHeight: 280)
    }
    .padding(18)
    .frame(minWidth: 360)
    .background(palette.canvas)
    .environment(\.consolePalette, palette)
  }
}

private struct DiffToolbarIconButton: View {
  let systemImage: String
  let active: Bool
  var loading = false
  let help: String
  let action: () -> Void

  @Environment(\.consolePalette) private var palette
  @State private var isHovered = false

  var body: some View {
    Button(action: action) {
      Group {
        if loading {
          ProgressView()
            .controlSize(.small)
            .scaleEffect(0.72)
        } else {
          Image(systemName: systemImage)
            .font(.system(size: 11.5, weight: .medium))
        }
      }
      .frame(width: 24, height: 24)
      .foregroundStyle(active ? palette.text : palette.textMuted)
      .background(
        active
          ? palette.sidebarRowSelected
          : (isHovered ? palette.sidebarRowSelected.opacity(0.5) : Color.clear)
      )
      .clipShape(RoundedRectangle(cornerRadius: 6))
      .contentShape(RoundedRectangle(cornerRadius: 6))
    }
    .buttonStyle(.plain)
    .disabled(loading)
    .onHover { isHovered = $0 }
    .help(help)
    .accessibilityLabel(help)
  }
}
