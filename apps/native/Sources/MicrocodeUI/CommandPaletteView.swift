import MicrocodeCore
import SwiftUI

public struct CommandPaletteAction: Identifiable {
  public var id: String
  public var title: String
  public var shortcut: String
  public var icon: String?
  public var run: () -> Void

  public init(
    id: String,
    title: String,
    shortcut: String,
    icon: String? = nil,
    run: @escaping () -> Void
  ) {
    self.id = id
    self.title = title
    self.shortcut = shortcut
    self.icon = icon
    self.run = run
  }
}

private enum PaletteItem: Identifiable {
  case action(CommandPaletteAction)
  case thread(ThreadShell)

  var id: String {
    switch self {
    case .action(let action): return "action:\(action.id)"
    case .thread(let thread): return "thread:\(thread.id)"
    }
  }
}

public struct CommandPaletteView: View {
  @Bindable var client: MicrocodeClient
  var actions: [CommandPaletteAction]
  var onOpenThread: (String) -> Void
  var onDismiss: () -> Void
  public var embeddedInSheet: Bool = false
  @State private var query = ""
  @State private var selectedIndex = 0
  @FocusState private var searchFocused: Bool
  @Environment(\.consolePalette) private var palette

  public init(
    client: MicrocodeClient,
    actions: [CommandPaletteAction] = [],
    embeddedInSheet: Bool = false,
    onOpenThread: @escaping (String) -> Void,
    onDismiss: @escaping () -> Void
  ) {
    self.client = client
    self.actions = actions
    self.embeddedInSheet = embeddedInSheet
    self.onOpenThread = onOpenThread
    self.onDismiss = onDismiss
  }

  private var showsDesktopFooter: Bool {
    #if os(iOS)
    false
    #else
    !embeddedInSheet
    #endif
  }

  public var body: some View {
    let currentActions = filteredActions
    let currentThreads = matches
    let allItems = items(actions: currentActions, threads: currentThreads)

    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 10) {
        Image(systemName: "magnifyingglass")
          .font(.system(size: 13, weight: .medium))
          .foregroundStyle(palette.textMuted)
        TextField("Search commands, projects, and threads…", text: $query)
          .textFieldStyle(.plain)
          .focusEffectDisabled()
          .tint(palette.ember)
          .font(ConsoleFont.sans(14))
          .focused($searchFocused)
          .onSubmit { activateSelected(in: allItems) }
        if !query.isEmpty {
          Button {
            query = ""
            searchFocused = true
          } label: {
            Image(systemName: "xmark.circle.fill")
              .font(.system(size: 13))
              .foregroundStyle(palette.textMuted)
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Clear search")
        }
      }
      .padding(.horizontal, 14)
      .padding(.vertical, 12)

      Rectangle().fill(palette.hairline).frame(height: 1)

      if allItems.isEmpty {
        emptyState
      } else {
        ScrollViewReader { proxy in
          ScrollView {
            VStack(alignment: .leading, spacing: 2) {
              if !currentActions.isEmpty {
                sectionHeader("Actions")
                ForEach(Array(currentActions.enumerated()), id: \.element.id) { index, action in
                  actionRow(action, index: index)
                    .id("action:\(action.id)")
                }
              }
              if !currentThreads.isEmpty {
                if !currentActions.isEmpty {
                  Rectangle()
                    .fill(palette.hairline)
                    .frame(height: 1)
                    .padding(.horizontal, 12)
                    .padding(.top, 8)
                }
                sectionHeader("Threads")
                ForEach(Array(currentThreads.enumerated()), id: \.element.id) { offset, thread in
                  let index = currentActions.count + offset
                  threadRow(thread, index: index)
                    .id("thread:\(thread.id)")
                }
              }
            }
            .padding(.bottom, 8)
          }
          .onChange(of: selectedIndex) { _, next in
            guard allItems.indices.contains(next) else { return }
            withAnimation(.easeOut(duration: 0.12)) {
              proxy.scrollTo(allItems[next].id, anchor: .center)
            }
          }
        }
      }

      if showsDesktopFooter {
        Rectangle().fill(palette.hairline).frame(height: 1)

        HStack(spacing: 14) {
          footerHint(["↑", "↓"], label: "Navigate")
          footerHint(["↩"], label: "Select")
          footerHint(["Esc"], label: "Close")
          Spacer()
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(palette.sidebar.opacity(0.6))
      }
    }
    .modifier(PaletteSurfaceModifier(embeddedInSheet: embeddedInSheet, palette: palette))
    .onAppear {
      selectedIndex = 0
      searchFocused = true
    }
    .onChange(of: query) { _, _ in
      selectedIndex = 0
    }
    .onKeyPress(.upArrow) {
      moveSelection(by: -1, count: allItems.count)
      return .handled
    }
    .onKeyPress(.downArrow) {
      moveSelection(by: 1, count: allItems.count)
      return .handled
    }
    .onKeyPress(.escape) {
      onDismiss()
      return .handled
    }
    .onKeyPress(.return) {
      guard !searchFocused else { return .ignored }
      activateSelected(in: allItems)
      return .handled
    }
  }

  private var emptyState: some View {
    VStack(spacing: 6) {
      Spacer()
      Image(systemName: "magnifyingglass")
        .font(.system(size: 18, weight: .regular))
        .foregroundStyle(palette.textMuted.opacity(0.7))
      Text("No matching commands or threads")
        .font(ConsoleFont.sans(13, weight: .medium))
        .foregroundStyle(palette.text)
      Text("Try a different search term")
        .font(ConsoleFont.sans(12))
        .foregroundStyle(palette.textMuted)
      Spacer()
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .padding(24)
  }

  private func sectionHeader(_ title: String) -> some View {
    Text(title)
      .font(ConsoleFont.sans(11, weight: .medium))
      .foregroundStyle(palette.textMuted)
      .padding(.horizontal, 14)
      .padding(.top, 10)
      .padding(.bottom, 3)
  }

  private func actionRow(_ action: CommandPaletteAction, index: Int) -> some View {
    let selected = selectedIndex == index
    return Button {
      action.run()
      onDismiss()
    } label: {
      HStack(spacing: 10) {
        Image(systemName: action.icon ?? "command")
          .font(.system(size: 12, weight: .medium))
          .foregroundStyle(selected ? palette.text : palette.textMuted)
          .frame(width: 16)
        Text(action.title)
          .font(ConsoleFont.sans(13, weight: selected ? .medium : .regular))
          .foregroundStyle(palette.text)
          .lineLimit(1)
        Spacer(minLength: 8)
        shortcutBadges(action.shortcut)
      }
      .padding(.horizontal, 10)
      .padding(.vertical, 6)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(selected ? palette.sidebarRowSelected : Color.clear)
      .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
      .contentShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
    }
    .buttonStyle(.plain)
    .padding(.horizontal, 6)
    .onHover { hovering in
      if hovering { selectedIndex = index }
    }
  }

  private func threadRow(_ thread: ThreadShell, index: Int) -> some View {
    let selected = selectedIndex == index
    let project = projectTitle(thread.projectId)
    return Button {
      onOpenThread(thread.id)
      onDismiss()
    } label: {
      HStack(spacing: 10) {
        Image(systemName: "bubble.left")
          .font(.system(size: 12))
          .foregroundStyle(selected ? palette.text : palette.textMuted)
          .frame(width: 16)
        Text(thread.title)
          .font(ConsoleFont.sans(13, weight: selected ? .medium : .regular))
          .foregroundStyle(palette.text)
          .lineLimit(1)
        Spacer(minLength: 8)
        if !project.isEmpty {
          Text(project)
            .font(ConsoleFont.sans(11))
            .foregroundStyle(palette.textMuted)
            .lineLimit(1)
        }
      }
      .padding(.horizontal, 10)
      .padding(.vertical, 6)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(selected ? palette.sidebarRowSelected : Color.clear)
      .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
      .contentShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
    }
    .buttonStyle(.plain)
    .padding(.horizontal, 6)
    .onHover { hovering in
      if hovering { selectedIndex = index }
    }
  }

  @ViewBuilder
  private func shortcutBadges(_ shortcut: String) -> some View {
    let parts = shortcut.split(separator: " ").map(String.init)
    if !parts.isEmpty {
      HStack(spacing: 3) {
        ForEach(Array(parts.enumerated()), id: \.offset) { _, key in
          keycap(key)
        }
      }
    }
  }

  private func footerHint(_ keys: [String], label: String) -> some View {
    HStack(spacing: 4) {
      HStack(spacing: 2) {
        ForEach(Array(keys.enumerated()), id: \.offset) { _, key in
          keycap(key)
        }
      }
      Text(label)
        .font(ConsoleFont.sans(11))
        .foregroundStyle(palette.textMuted)
    }
  }

  private func keycap(_ label: String) -> some View {
    Text(label)
      .font(.system(size: 10.5, weight: .medium))
      .foregroundStyle(palette.textMuted)
      .padding(.horizontal, 4)
      .padding(.vertical, 1)
      .frame(minWidth: 18, minHeight: 17)
      .background(palette.codeSlab)
      .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
      .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).stroke(palette.hairlineStrong, lineWidth: 1))
  }

  private func items(actions: [CommandPaletteAction], threads: [ThreadShell]) -> [PaletteItem] {
    actions.map(PaletteItem.action) + threads.map(PaletteItem.thread)
  }

  private func moveSelection(by delta: Int, count: Int) {
    guard count > 0 else { return }
    let next = (selectedIndex + delta + count) % count
    selectedIndex = next
  }

  private func activateSelected(in items: [PaletteItem]) {
    guard !items.isEmpty else { return }
    let index = min(max(selectedIndex, 0), items.count - 1)
    switch items[index] {
    case .action(let action):
      action.run()
    case .thread(let thread):
      onOpenThread(thread.id)
    }
    onDismiss()
  }

  private var filteredActions: [CommandPaletteAction] {
    let needle = trimmedQuery
    if needle.isEmpty { return actions }
    return actions.filter { $0.title.lowercased().contains(needle) }
  }

  private var matches: [ThreadShell] {
    let needle = trimmedQuery
    let threads = client.visibleThreads
    if needle.isEmpty { return Array(threads.prefix(8)) }
    return threads.filter { thread in
      thread.title.lowercased().contains(needle)
        || projectTitle(thread.projectId).lowercased().contains(needle)
    }
  }

  private var trimmedQuery: String {
    query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
  }

  private func projectTitle(_ id: String) -> String {
    client.shell.projects.first(where: { $0.id == id })?.title ?? ""
  }
}

private struct PaletteSurfaceModifier: ViewModifier {
  let embeddedInSheet: Bool
  let palette: ConsolePalette

  func body(content: Content) -> some View {
    if embeddedInSheet {
      content
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(palette.canvas)
    } else {
      content
        .frame(minWidth: 280, idealWidth: 540, maxWidth: 540, minHeight: 240, idealHeight: 430, maxHeight: 460)
        .background(palette.slab)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(palette.hairlineStrong, lineWidth: 1))
        .shadow(color: .black.opacity(0.2), radius: 24, y: 10)
    }
  }
}
