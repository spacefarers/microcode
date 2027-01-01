import Foundation

/// How the phone workspace places the thread list and the open chat.
public enum WorkspaceShell: String, Equatable, Sendable {
  /// Thread list is the root. A chat, file, or tool pushes over it.
  case compact
  /// The chat uses the full window. The thread list floats over it.
  case floatingSidebar
  /// The thread list sits in a column beside the chat.
  case columns
}

/// An active fold, in the window's coordinates.
public struct WorkspaceDivision: Equatable, Sendable {
  public var x: Double
  public var y: Double
  public var width: Double
  public var height: Double

  public init(x: Double, y: Double, width: Double, height: Double) {
    self.x = x
    self.y = y
    self.width = width
    self.height = height
  }

  /// A book fold runs down the display. A laptop fold runs across it.
  public var isVertical: Bool { height >= width }
}

public struct WorkspaceLayoutInput: Equatable, Sendable {
  public var width: Double
  public var height: Double
  public var horizontalRegular: Bool
  /// True on a foldable, including poses where the system bar is horizontal.
  public var foldable: Bool
  public var safeLeading: Double
  public var safeTrailing: Double
  public var division: WorkspaceDivision?

  public init(
    width: Double,
    height: Double,
    horizontalRegular: Bool,
    foldable: Bool,
    safeLeading: Double = 0,
    safeTrailing: Double = 0,
    division: WorkspaceDivision? = nil
  ) {
    self.width = width
    self.height = height
    self.horizontalRegular = horizontalRegular
    self.foldable = foldable
    self.safeLeading = safeLeading
    self.safeTrailing = safeTrailing
    self.division = division
  }
}

public struct WorkspaceLayoutPlan: Equatable, Sendable {
  public var shell: WorkspaceShell
  public var listWidth: Double
  /// Empty space kept on the fold between the list and the chat.
  public var listGap: Double
  public var inspectorBesideChat: Bool
  public var sideChatBesideMain: Bool
  /// The list steps aside so the main chat and side chat both stay readable.
  public var collapseListForSideChat: Bool

  public init(
    shell: WorkspaceShell,
    listWidth: Double,
    listGap: Double,
    inspectorBesideChat: Bool,
    sideChatBesideMain: Bool,
    collapseListForSideChat: Bool
  ) {
    self.shell = shell
    self.listWidth = listWidth
    self.listGap = listGap
    self.inspectorBesideChat = inspectorBesideChat
    self.sideChatBesideMain = sideChatBesideMain
    self.collapseListForSideChat = collapseListForSideChat
  }
}

/// Places the native workspace from the window, not from a device name.
/// Folded Duo stays compact. Unfolded portrait floats the list. Landscape and iPad use columns.
public enum WorkspaceLayout {
  public static let sidebarMin = 280.0
  public static let sidebarMax = 380.0
  public static let chatMin = 320.0
  public static let sideChatPairMin = 560.0
  public static let inspectorMinViewport = 820.0
  public static let floatingListWidth = 350.0
  public static let compactMaxWidth = 600.0

  public static func plan(_ input: WorkspaceLayoutInput) -> WorkspaceLayoutPlan {
    let usable = max(0, input.width - input.safeLeading - input.safeTrailing)
    if !input.horizontalRegular || usable < compactMaxWidth || input.height < 400 {
      return WorkspaceLayoutPlan(
        shell: .compact,
        listWidth: 0,
        listGap: 0,
        inspectorBesideChat: false,
        sideChatBesideMain: false,
        collapseListForSideChat: false
      )
    }

    var shell: WorkspaceShell =
      input.foldable && input.width < input.height ? .floatingSidebar : .columns
    var listWidth =
      shell == .floatingSidebar
      ? floatingListWidth
      : min(sidebarMax, max(sidebarMin, (input.width * 0.32).rounded()))
    var listGap = 0.0

    // A book fold is the split. Keep the list and the chat on opposite sides of the crease.
    if let division = input.division, division.isVertical {
      let leading = division.x - input.safeLeading
      let trailing = input.width - division.x - division.width - input.safeTrailing
      if leading >= sidebarMin, trailing >= chatMin {
        shell = .columns
        listWidth = leading
        listGap = division.width
      }
    }

    let listConsumes = shell == .columns ? listWidth + listGap : 0
    let chatWidth = max(0, usable - listConsumes)
    let sideChatBesideMain = chatWidth >= sideChatPairMin
    // Two transcripts beside a column list need about 340pt each. Otherwise the list steps aside.
    let collapseListForSideChat =
      shell == .columns && usable >= sideChatPairMin && chatWidth < 680
    let inspectorRoom = input.width - listWidth - listGap - sidebarMin
    let inspectorBesideChat =
      shell == .columns
      && input.division == nil
      && input.width >= inspectorMinViewport
      && inspectorRoom >= chatMin

    return WorkspaceLayoutPlan(
      shell: shell,
      listWidth: listWidth,
      listGap: listGap,
      inspectorBesideChat: inspectorBesideChat,
      sideChatBesideMain: sideChatBesideMain,
      collapseListForSideChat: collapseListForSideChat
    )
  }
}
