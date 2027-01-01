import MicrocodeCore
import SwiftUI
#if os(macOS)
import AppKit
#endif

public struct SideChatPane: View {
  @Bindable var client: MicrocodeClient
  var compact: Bool
  var onCloseTab: (() -> Void)?
  @Environment(\.consolePalette) private var palette
  @State private var measuredWidth: CGFloat = 0
  @State private var showInheritedContext = false

  private var isCompact: Bool {
    compact || (measuredWidth > 0 && measuredWidth < 480)
  }

  public init(client: MicrocodeClient, compact: Bool = false, onCloseTab: (() -> Void)? = nil) {
    self.client = client
    self.compact = compact
    self.onCloseTab = onCloseTab
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      header
      Rectangle().fill(palette.hairline).frame(height: 1)
      if client.sideChatThreadId == nil {
        empty
      } else {
        contextDivider
        Rectangle().fill(palette.hairline).frame(height: 1)
        Group {
          if client.sideChatProjection == nil {
            loading
          } else {
            transcript
          }
        }
        .composerBottomDock(
          client: client,
          compact: isCompact,
          usesSideChat: true,
          horizontalPadding: isCompact ? 12 : 16
        )
      }
    }
    .onGeometryChange(for: CGFloat.self) { proxy in
      proxy.size.width
    } action: { width in
      if abs(width - measuredWidth) > 1 { measuredWidth = width }
    }
    .onChange(of: client.sideChatThreadId) { _, _ in
      showInheritedContext = false
    }
    .background(palette.canvas)
    .duoClearSideBar()
    .task {
      if client.sideChatThreadId == nil, client.canOpenSideChat {
        await client.openSideChat()
      }
    }
  }

  private var header: some View {
    let history = client.sideChatHistory
    return HStack(spacing: 4) {
      Text(client.sideChatThread?.title ?? SideChatCommands.title)
        .font(ConsoleFont.sans(13, weight: .medium))
        .lineLimit(1)
        .truncationMode(.tail)
      Spacer(minLength: 6)
      if !history.isEmpty {
        Menu {
          ForEach(history) { item in
            Button {
              Task { await client.openSideChat(id: item.id) }
            } label: {
              HStack {
                Text(item.title.isEmpty ? SideChatCommands.title : item.title)
                if item.id == client.sideChatThreadId {
                  Image(systemName: "checkmark")
                }
              }
            }
          }
          Divider()
          Button {
            Task { await client.startNewSideChat() }
          } label: {
            Label("New side chat", systemImage: "plus")
          }
        } label: {
          Image(systemName: "clock.arrow.circlepath")
            .font(.system(size: 12.5, weight: .regular))
            .frame(width: 26, height: 26)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(palette.textMuted)
        .accessibilityLabel("Side chat history")
        .help("Switch between side chats (\(history.count))")
      }
      Button {
        Task { await client.startNewSideChat() }
      } label: {
        Image(systemName: "square.and.pencil")
          .font(.system(size: 12.5, weight: .regular))
          .frame(width: 26, height: 26)
          .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .foregroundStyle(client.canOpenSideChat ? palette.textMuted : palette.textMuted.opacity(0.45))
      .disabled(!client.canOpenSideChat)
      .accessibilityLabel("New side chat")
      .help("Start a new side chat")
      Button {
        client.addSideChatToParentDraft()
      } label: {
        if isCompact {
          Image(systemName: "text.badge.plus")
            .font(.system(size: 13, weight: .regular))
            .frame(width: 26, height: 26)
            .contentShape(Rectangle())
        } else {
          Text("Add to chat")
            .padding(.horizontal, 6)
            .frame(height: 26)
            .contentShape(Rectangle())
        }
      }
      .buttonStyle(.plain)
      .font(ConsoleFont.sans(12))
      .foregroundStyle(client.canAddSideChatToChat ? palette.text : palette.textMuted.opacity(0.5))
      .disabled(!client.canAddSideChatToChat)
      .accessibilityLabel("Add to chat")
      .help(client.canAddSideChatToChat
        ? "Adds this side chat to the main thread's next message."
        : SurfaceCopy.sideChatUnavailable)
      Button {
        Task {
          await client.deleteSideChat()
          onCloseTab?()
        }
      } label: {
        Image(systemName: "trash")
          .font(.system(size: 12.5, weight: .regular))
          .frame(width: 26, height: 26)
          .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .foregroundStyle(client.sideChatThreadId == nil ? palette.textMuted.opacity(0.45) : palette.textMuted)
      .disabled(client.sideChatThreadId == nil)
      .accessibilityLabel("Delete side chat")
      .help("Delete side chat")
      Button {
        Task {
          await client.closeSideChat(deleteIfUnused: true)
          onCloseTab?()
        }
      } label: {
        Image(systemName: "xmark")
          .font(.system(size: 12, weight: .medium))
          .frame(width: 26, height: 26)
          .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .foregroundStyle(palette.textMuted)
      .accessibilityLabel("Close side chat")
      .help("Close side chat")
    }
    .padding(.leading, isCompact ? 12 : 16)
    .padding(.trailing, isCompact ? 6 : 10)
    .frame(height: 38)
    .background(palette.canvas)
  }

  private var contextDivider: some View {
    HStack(spacing: 6) {
      Image(systemName: "bubble.left.and.bubble.right")
        .font(.system(size: 11))
        .foregroundStyle(palette.textMuted)
      Text(SideChatCommands.contextDividerPrefix)
        .foregroundStyle(palette.textMuted)
        .fixedSize()
      Text(client.sideChatParentTitle)
        .font(ConsoleFont.sans(12, weight: .medium))
        .foregroundStyle(palette.text)
        .lineLimit(1)
        .truncationMode(.tail)
      Spacer(minLength: 0)
    }
    .font(ConsoleFont.sans(12))
    .padding(.horizontal, isCompact ? 12 : 16)
    .padding(.vertical, 8)
    .background(palette.surface.opacity(0.45))
  }

  private var loading: some View {
    VStack(spacing: 10) {
      Spacer()
      ProgressView()
        .controlSize(.small)
      Text("Loading side chat…")
        .font(ConsoleFont.sans(13))
        .foregroundStyle(palette.textMuted)
      Spacer()
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  private var transcript: some View {
    let rows = client.sideChatProjection?.rows ?? []
    let split = SideChatCommands.splitInheritedRows(
      rows,
      sideChatCreatedAt: client.sideChatThread?.createdAt
    )
    let inherited = split.inherited
    let current = split.current

    return ScrollView {
      LazyVStack(alignment: .leading, spacing: 14) {
        if !inherited.isEmpty {
          Button {
            withAnimation(.easeOut(duration: 0.16)) {
              showInheritedContext.toggle()
            }
          } label: {
            HStack(spacing: 6) {
              Image(systemName: showInheritedContext ? "chevron.down" : "chevron.right")
                .font(.system(size: 10, weight: .semibold))
              Text(showInheritedContext
                ? "Hide parent context (\(inherited.count))"
                : "Parent context (\(inherited.count))")
                .font(ConsoleFont.sans(11.5, weight: .medium))
              Spacer(minLength: 0)
            }
            .foregroundStyle(palette.textMuted)
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(palette.surface)
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.hairline, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain)

          if showInheritedContext {
            VStack(alignment: .leading, spacing: 12) {
              ForEach(inherited) { row in
                TranscriptRowView(row: row, compact: isCompact)
              }
            }
            .padding(.leading, 8)
            .overlay(alignment: .leading) {
              Rectangle().fill(palette.hairlineStrong).frame(width: 2)
            }
            .opacity(0.82)
          }
        }

        if current.isEmpty {
          VStack(spacing: 6) {
            Text("Ask a quick follow-up without cluttering the main thread.")
              .font(ConsoleFont.sans(13))
              .foregroundStyle(palette.textMuted)
              .multilineTextAlignment(.center)
          }
          .frame(maxWidth: .infinity)
          .padding(.vertical, 28)
        } else {
          ForEach(current) { row in
            TranscriptRowView(row: row, compact: isCompact)
          }
        }
      }
      .padding(.horizontal, isCompact ? 12 : 16)
      .padding(.top, 12)
      .padding(.bottom, 26)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  private var empty: some View {
    VStack(spacing: 8) {
      Spacer()
      Text(client.canOpenSideChat ? "Opening side chat…" : SurfaceCopy.sideChatUnavailable)
        .font(ConsoleFont.sans(13))
        .foregroundStyle(palette.textMuted)
        .multilineTextAlignment(.center)
        .padding(.horizontal, isCompact ? 12 : 16)
      Spacer()
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

/// Draggable vertical splitter for resizing side-by-side chat panes on iOS (Duo/iPad) and macOS.
public struct SideChatResizeHandle: View {
  @Binding var width: CGFloat
  var minWidth: CGFloat
  var maxWidth: CGFloat
  var defaultWidth: CGFloat
  @Environment(\.consolePalette) private var palette
  @State private var dragStartWidth: CGFloat?
  @State private var isHovering = false

  public init(
    width: Binding<CGFloat>,
    minWidth: CGFloat = 280,
    maxWidth: CGFloat = 680,
    defaultWidth: CGFloat = 380
  ) {
    self._width = width
    self.minWidth = minWidth
    self.maxWidth = maxWidth
    self.defaultWidth = defaultWidth
  }

  public var body: some View {
    ZStack {
      Rectangle()
        .fill(dragStartWidth != nil ? palette.ember.opacity(0.65) : (isHovering ? palette.hairlineStrong : palette.hairline))
        .frame(width: dragStartWidth != nil ? 2 : 1)
      #if os(iOS)
      Capsule()
        .fill(dragStartWidth != nil ? palette.ember : palette.hairlineStrong)
        .frame(width: 4, height: 32)
      #endif
    }
    #if os(iOS)
    .frame(width: 22)
    #else
    .frame(width: 8)
    #endif
    .frame(maxHeight: .infinity)
    .contentShape(Rectangle())
    .gesture(
      DragGesture(minimumDistance: 1, coordinateSpace: .global)
        .onChanged { value in
          let start = dragStartWidth ?? width
          if dragStartWidth == nil { dragStartWidth = start }
          // Trailing pane widens when dragging left (negative translation.width).
          let proposed = start - value.translation.width
          width = min(max(proposed, minWidth), maxWidth)
        }
        .onEnded { _ in
          dragStartWidth = nil
        }
    )
    .onTapGesture(count: 2) {
      width = min(max(defaultWidth, minWidth), maxWidth)
    }
    #if os(macOS)
    .onHover { hovering in
      isHovering = hovering
      if hovering {
        NSCursor.resizeLeftRight.push()
      } else {
        NSCursor.pop()
      }
    }
    #endif
    .accessibilityLabel("Resize side chat")
  }
}
