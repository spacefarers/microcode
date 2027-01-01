import MicrocodeCore
import SwiftUI

struct PullRequestDetailSheet: View {
  @Bindable var client: MicrocodeClient
  let row: PullRequestRow
  var onClose: () -> Void
  @Environment(\.consolePalette) private var palette
  @State private var detail: PullRequestDetailModel?
  @State private var loading = true
  @State private var error: String?
  @State private var commentText = ""
  @State private var busyAction: String?
  @State private var banner: String?

  var body: some View {
    VStack(spacing: 0) {
      header
      Rectangle().fill(palette.hairline).frame(height: 1)
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          if let banner {
            statusBanner(banner, isError: false)
          }
          if let error {
            statusBanner(error, isError: true)
          }
          if loading && detail == nil {
            HStack(spacing: 10) {
              ProgressView().controlSize(.small)
              Text("Loading pull request…")
                .font(ConsoleFont.sans(13))
                .foregroundStyle(palette.textMuted)
            }
            .padding(.vertical, 24)
          } else if let detail {
            metaSection(detail)
            actionBar(detail)
            if !detail.labels.isEmpty {
              labelStrip(detail.labels)
            }
            if !detail.checks.isEmpty {
              checksSection(detail.checks)
            }
            bodySection(detail.body)
            commentComposer(placeholder: "Add a comment…") {
              await postComment()
            }
          }
        }
        .padding(18)
        .frame(maxWidth: 760, alignment: .leading)
        .frame(maxWidth: .infinity, alignment: .topLeading)
      }
    }
    .background(palette.canvas)
    .environment(\.consolePalette, palette)
    #if os(macOS)
    .frame(minWidth: 560, minHeight: 520)
    #endif
    .task { await reload() }
  }

  private var header: some View {
    HStack(spacing: 10) {
      Image(systemName: "arrow.triangle.branch")
        .font(.system(size: 13, weight: .semibold))
        .foregroundStyle(palette.ember)
      Text("\(row.repository) #\(row.number)")
        .font(ConsoleFont.mono(12, weight: .medium))
        .foregroundStyle(palette.textMuted)
        .lineLimit(1)
      Spacer()
      if let urlString = detail?.url, let url = URL(string: urlString), !urlString.isEmpty {
        Link(destination: url) {
          Image(systemName: "arrow.up.right.square")
            .font(.system(size: 13))
            .foregroundStyle(palette.textMuted)
        }
        .accessibilityLabel("Open in browser")
      }
      Button {
        Task { await reload() }
      } label: {
        Image(systemName: "arrow.clockwise")
          .font(.system(size: 12.5))
          .foregroundStyle(palette.textMuted)
          .frame(width: 28, height: 28)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Refresh pull request")
      Button(action: onClose) {
        Image(systemName: "xmark")
          .font(.system(size: 12.5, weight: .medium))
          .foregroundStyle(palette.textMuted)
          .frame(width: 28, height: 28)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Close")
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 10)
  }

  private func metaSection(_ d: PullRequestDetailModel) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(d.title)
        .font(ConsoleFont.sans(18, weight: .semibold))
        .foregroundStyle(palette.text)
      HStack(spacing: 8) {
        statePill(d.isDraft ? "Draft" : d.state.capitalized, color: d.state.lowercased() == "merged" ? .purple : (d.state.lowercased() == "open" ? palette.success : palette.ember))
        if !d.author.isEmpty {
          Text("@\(d.author)")
            .font(ConsoleFont.sans(12))
            .foregroundStyle(palette.textMuted)
        }
        Text("+\(d.additions)")
          .font(ConsoleFont.mono(11, weight: .medium))
          .foregroundStyle(palette.success)
        Text("-\(d.deletions)")
          .font(ConsoleFont.mono(11, weight: .medium))
          .foregroundStyle(palette.ember)
        Text("\(d.changedFiles) files")
          .font(ConsoleFont.mono(11))
          .foregroundStyle(palette.textMuted)
      }
      if !d.headBranch.isEmpty || !d.baseBranch.isEmpty {
        Text("\(d.headBranch) → \(d.baseBranch)")
          .font(ConsoleFont.mono(11))
          .foregroundStyle(palette.textMuted)
          .lineLimit(1)
      }
    }
  }

  private func actionBar(_ d: PullRequestDetailModel) -> some View {
    HStack(spacing: 8) {
      if d.canMerge {
        Button {
          Task { await runAction("merge", mergeMethod: "squash", expectedHeadSha: d.headSha, label: "Merged") }
        } label: {
          Text(busyAction == "merge" ? "Merging…" : "Squash & merge")
        }
        .buttonStyle(EmberButtonStyle())
        .disabled(busyAction != nil)
      }
      if d.canMarkReady {
        secondaryButton(busyAction == "ready" ? "Updating…" : "Ready for review") {
          Task { await runAction("ready", label: "Marked ready for review") }
        }
        .disabled(busyAction != nil)
      }
      if d.canClose {
        secondaryButton(busyAction == "close" ? "Closing…" : "Close") {
          Task { await runAction("close", label: "Pull request closed") }
        }
        .disabled(busyAction != nil)
      }
      if d.canReopen {
        secondaryButton(busyAction == "reopen" ? "Reopening…" : "Reopen") {
          Task { await runAction("reopen", label: "Pull request reopened") }
        }
        .disabled(busyAction != nil)
      }
      Spacer(minLength: 0)
    }
  }

  private func checksSection(_ checks: [ReviewCheckItem]) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text("CHECKS (\(checks.count))")
        .font(ConsoleFont.mono(10, weight: .medium))
        .tracking(0.6)
        .foregroundStyle(palette.textMuted)
      VStack(spacing: 0) {
        ForEach(Array(checks.enumerated()), id: \.element.id) { idx, check in
          if idx > 0 { Rectangle().fill(palette.hairline).frame(height: 1).padding(.leading, 12) }
          HStack(spacing: 8) {
            let icon = checkIcon(check)
            Image(systemName: icon.symbol)
              .font(.system(size: 11.5))
              .foregroundStyle(icon.color)
            Text(check.name)
              .font(ConsoleFont.sans(12.5))
              .foregroundStyle(palette.text)
              .lineLimit(1)
            Spacer()
            Text(check.conclusion.isEmpty ? check.status : check.conclusion)
              .font(ConsoleFont.mono(10.5))
              .foregroundStyle(palette.textMuted)
          }
          .padding(.horizontal, 12)
          .padding(.vertical, 8)
        }
      }
      .background(palette.surface)
      .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.hairline, lineWidth: 1))
      .clipShape(RoundedRectangle(cornerRadius: 10))
    }
  }

  private func checkIcon(_ check: ReviewCheckItem) -> (symbol: String, color: Color) {
    let val = (check.conclusion.isEmpty ? check.status : check.conclusion).lowercased()
    if ["success", "passed", "neutral", "skipped"].contains(val) {
      return ("checkmark.circle.fill", palette.success)
    }
    if ["failure", "failed", "error", "timed_out", "cancelled"].contains(val) {
      return ("xmark.circle.fill", palette.ember)
    }
    return ("clock.fill", palette.textMuted)
  }

  private func bodySection(_ text: String) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text("DESCRIPTION")
        .font(ConsoleFont.mono(10, weight: .medium))
        .tracking(0.6)
        .foregroundStyle(palette.textMuted)
      if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        Text("No description provided.")
          .font(ConsoleFont.sans(13))
          .foregroundStyle(palette.textMuted)
      } else {
        MarkdownLite(text: text, compact: true, bodyFontSize: 13.5)
          .padding(12)
          .frame(maxWidth: .infinity, alignment: .leading)
          .background(palette.surface)
          .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.hairline, lineWidth: 1))
          .clipShape(RoundedRectangle(cornerRadius: 10))
      }
    }
  }

  private func labelStrip(_ labels: [String]) -> some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 6) {
        ForEach(labels, id: \.self) { label in
          Text(label)
            .font(ConsoleFont.mono(10.5))
            .foregroundStyle(palette.textMuted)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(palette.surface)
            .overlay(Capsule().stroke(palette.hairlineStrong, lineWidth: 1))
            .clipShape(Capsule())
        }
      }
    }
  }

  private func commentComposer(placeholder: String, onSend: @escaping () async -> Void) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("COMMENT")
        .font(ConsoleFont.mono(10, weight: .medium))
        .tracking(0.6)
        .foregroundStyle(palette.textMuted)
      TextField(placeholder, text: $commentText, axis: .vertical)
        .textFieldStyle(.plain)
        .font(ConsoleFont.sans(13))
        .lineLimit(3...8)
        .padding(10)
        .background(palette.surface)
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.hairlineStrong, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 10))
      HStack {
        Spacer()
        Button(busyAction == "comment" ? "Posting…" : "Post comment") {
          Task { await onSend() }
        }
        .buttonStyle(EmberButtonStyle())
        .disabled(commentText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busyAction != nil)
      }
    }
  }

  private func secondaryButton(_ title: String, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Text(title)
        .font(ConsoleFont.sans(12.5, weight: .medium))
        .foregroundStyle(palette.text)
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .background(palette.surface)
        .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.hairlineStrong, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 8))
    }
    .buttonStyle(.plain)
  }

  private func statePill(_ label: String, color: Color) -> some View {
    Text(label)
      .font(ConsoleFont.sans(11.5, weight: .semibold))
      .foregroundStyle(color)
      .padding(.horizontal, 8)
      .padding(.vertical, 3)
      .background(color.opacity(0.12))
      .clipShape(Capsule())
  }

  private func statusBanner(_ message: String, isError: Bool) -> some View {
    Text(message)
      .font(ConsoleFont.sans(12.5))
      .foregroundStyle(isError ? palette.ember : palette.success)
      .padding(.horizontal, 12)
      .padding(.vertical, 8)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background((isError ? palette.ember : palette.success).opacity(0.1))
      .clipShape(RoundedRectangle(cornerRadius: 8))
  }

  private func reload() async {
    loading = true
    error = nil
    do {
      detail = try await client.fetchPullRequestDetail(row)
    } catch {
      self.error = error.localizedDescription
    }
    loading = false
  }

  private func runAction(
    _ action: String,
    mergeMethod: String? = nil,
    expectedHeadSha: String? = nil,
    label: String
  ) async {
    busyAction = action
    error = nil
    banner = nil
    do {
      try await client.runPullRequestAction(row, action: action, mergeMethod: mergeMethod, expectedHeadSha: expectedHeadSha)
      banner = label
      await reload()
    } catch {
      self.error = error.localizedDescription
    }
    busyAction = nil
  }

  private func postComment() async {
    let trimmed = commentText.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return }
    busyAction = "comment"
    error = nil
    banner = nil
    do {
      try await client.commentOnPullRequest(row, body: trimmed)
      commentText = ""
      banner = "Comment posted."
    } catch {
      self.error = error.localizedDescription
    }
    busyAction = nil
  }
}

struct IssueDetailSheet: View {
  @Bindable var client: MicrocodeClient
  let row: IssueRow
  var onClose: () -> Void
  @Environment(\.consolePalette) private var palette
  @State private var detail: IssueDetailModel?
  @State private var loading = true
  @State private var error: String?
  @State private var banner: String?
  @State private var commentText = ""
  @State private var busy = false

  var body: some View {
    VStack(spacing: 0) {
      header
      Rectangle().fill(palette.hairline).frame(height: 1)
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          if let banner {
            bannerView(banner, isError: false)
          }
          if let error {
            bannerView(error, isError: true)
          }
          if loading && detail == nil {
            HStack(spacing: 10) {
              ProgressView().controlSize(.small)
              Text("Loading issue…")
                .font(ConsoleFont.sans(13))
                .foregroundStyle(palette.textMuted)
            }
            .padding(.vertical, 24)
          } else if let detail {
            metaSection(detail)
            if detail.writable && !detail.availableStates.isEmpty {
              stateBar(detail)
            }
            bodySection(detail.body)
            commentsSection(detail.comments)
            if detail.writable {
              VStack(alignment: .leading, spacing: 8) {
                Text("COMMENT")
                  .font(ConsoleFont.mono(10, weight: .medium))
                  .tracking(0.6)
                  .foregroundStyle(palette.textMuted)
                TextField("Add a comment…", text: $commentText, axis: .vertical)
                  .textFieldStyle(.plain)
                  .font(ConsoleFont.sans(13))
                  .lineLimit(3...8)
                  .padding(10)
                  .background(palette.surface)
                  .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.hairlineStrong, lineWidth: 1))
                  .clipShape(RoundedRectangle(cornerRadius: 10))
                HStack {
                  Spacer()
                  Button(busy ? "Posting…" : "Post comment") {
                    Task { await postComment() }
                  }
                  .buttonStyle(EmberButtonStyle())
                  .disabled(commentText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy)
                }
              }
            }
          }
        }
        .padding(18)
        .frame(maxWidth: 760, alignment: .leading)
        .frame(maxWidth: .infinity, alignment: .topLeading)
      }
    }
    .background(palette.canvas)
    .environment(\.consolePalette, palette)
    #if os(macOS)
    .frame(minWidth: 540, minHeight: 500)
    #endif
    .task { await reload(refresh: false) }
  }

  private var header: some View {
    HStack(spacing: 10) {
      Image(systemName: "circle.circle")
        .font(.system(size: 13, weight: .semibold))
        .foregroundStyle(palette.ember)
      Text(row.displayKey.isEmpty ? "#\(row.number)" : row.displayKey)
        .font(ConsoleFont.mono(12, weight: .medium))
        .foregroundStyle(palette.textMuted)
        .lineLimit(1)
      Spacer()
      if let urlString = detail?.url, let url = URL(string: urlString), !urlString.isEmpty {
        Link(destination: url) {
          Image(systemName: "arrow.up.right.square")
            .font(.system(size: 13))
            .foregroundStyle(palette.textMuted)
        }
        .accessibilityLabel("Open in browser")
      }
      Button {
        Task { await reload(refresh: true) }
      } label: {
        Image(systemName: "arrow.clockwise")
          .font(.system(size: 12.5))
          .foregroundStyle(palette.textMuted)
          .frame(width: 28, height: 28)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Refresh issue")
      Button(action: onClose) {
        Image(systemName: "xmark")
          .font(.system(size: 12.5, weight: .medium))
          .foregroundStyle(palette.textMuted)
          .frame(width: 28, height: 28)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Close")
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 10)
  }

  private func metaSection(_ d: IssueDetailModel) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(d.title)
        .font(ConsoleFont.sans(18, weight: .semibold))
        .foregroundStyle(palette.text)
      HStack(spacing: 8) {
        if !d.stateName.isEmpty {
          Text(d.stateName)
            .font(ConsoleFont.sans(11.5, weight: .semibold))
            .foregroundStyle(palette.ember)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(palette.ember.opacity(0.12))
            .clipShape(Capsule())
        }
        if !d.author.isEmpty {
          Text("@\(d.author)")
            .font(ConsoleFont.sans(12))
            .foregroundStyle(palette.textMuted)
        }
        ForEach(d.labels, id: \.self) { label in
          Text(label)
            .font(ConsoleFont.mono(10.5))
            .foregroundStyle(palette.textMuted)
            .padding(.horizontal, 7)
            .padding(.vertical, 2)
            .background(palette.surface)
            .overlay(Capsule().stroke(palette.hairlineStrong, lineWidth: 1))
            .clipShape(Capsule())
        }
      }
    }
  }

  private func stateBar(_ d: IssueDetailModel) -> some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 8) {
        ForEach(d.availableStates, id: \.self) { state in
          let active = state.caseInsensitiveCompare(d.stateName) == .orderedSame
          Button {
            guard !active else { return }
            Task { await changeState(state) }
          } label: {
            Text(state)
              .font(ConsoleFont.sans(12, weight: active ? .semibold : .regular))
              .foregroundStyle(active ? palette.accentForeground : palette.text)
              .padding(.horizontal, 11)
              .padding(.vertical, 6)
              .background(active ? palette.ember : palette.surface)
              .overlay(RoundedRectangle(cornerRadius: 8).stroke(active ? palette.ember : palette.hairlineStrong, lineWidth: 1))
              .clipShape(RoundedRectangle(cornerRadius: 8))
          }
          .buttonStyle(.plain)
          .disabled(busy)
        }
      }
    }
  }

  private func bodySection(_ text: String) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text("DESCRIPTION")
        .font(ConsoleFont.mono(10, weight: .medium))
        .tracking(0.6)
        .foregroundStyle(palette.textMuted)
      if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        Text("No description provided.")
          .font(ConsoleFont.sans(13))
          .foregroundStyle(palette.textMuted)
      } else {
        MarkdownLite(text: text, compact: true, bodyFontSize: 13.5)
          .padding(12)
          .frame(maxWidth: .infinity, alignment: .leading)
          .background(palette.surface)
          .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.hairline, lineWidth: 1))
          .clipShape(RoundedRectangle(cornerRadius: 10))
      }
    }
  }

  private func commentsSection(_ comments: [ItemCommentModel]) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("COMMENTS (\(comments.count))")
        .font(ConsoleFont.mono(10, weight: .medium))
        .tracking(0.6)
        .foregroundStyle(palette.textMuted)
      if comments.isEmpty {
        Text("No comments yet.")
          .font(ConsoleFont.sans(12.5))
          .foregroundStyle(palette.textMuted)
      } else {
        ForEach(comments) { c in
          VStack(alignment: .leading, spacing: 6) {
            HStack {
              Text("@\(c.author)")
                .font(ConsoleFont.sans(12, weight: .semibold))
                .foregroundStyle(palette.text)
              Spacer()
              if !c.createdAt.isEmpty {
                Text(c.createdAt.prefix(10))
                  .font(ConsoleFont.mono(10.5))
                  .foregroundStyle(palette.textMuted)
              }
            }
            MarkdownLite(text: c.body, compact: true, bodyFontSize: 13)
          }
          .padding(12)
          .frame(maxWidth: .infinity, alignment: .leading)
          .background(palette.surface)
          .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.hairline, lineWidth: 1))
          .clipShape(RoundedRectangle(cornerRadius: 10))
        }
      }
    }
  }

  private func bannerView(_ text: String, isError: Bool) -> some View {
    Text(text)
      .font(ConsoleFont.sans(12.5))
      .foregroundStyle(isError ? palette.ember : palette.success)
      .padding(.horizontal, 12)
      .padding(.vertical, 8)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background((isError ? palette.ember : palette.success).opacity(0.1))
      .clipShape(RoundedRectangle(cornerRadius: 8))
  }

  private func reload(refresh: Bool) async {
    loading = true
    error = nil
    do {
      detail = try await client.fetchIssueDetail(row, refresh: refresh)
    } catch {
      self.error = error.localizedDescription
    }
    loading = false
  }

  private func changeState(_ state: String) async {
    busy = true
    error = nil
    banner = nil
    do {
      try await client.setIssueState(row, state: state)
      banner = "Moved to \(state)."
      await reload(refresh: true)
    } catch {
      self.error = error.localizedDescription
    }
    busy = false
  }

  private func postComment() async {
    let trimmed = commentText.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return }
    busy = true
    error = nil
    banner = nil
    do {
      try await client.commentOnIssue(row, body: trimmed)
      commentText = ""
      banner = "Comment posted."
      await reload(refresh: true)
    } catch {
      self.error = error.localizedDescription
    }
    busy = false
  }
}
