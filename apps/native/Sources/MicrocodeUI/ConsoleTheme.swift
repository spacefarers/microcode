import SwiftUI
#if os(iOS)
import UIKit
#endif

public enum ConsoleAppearance: String, CaseIterable, Sendable {
  case light
  case dark
}

public struct ConsolePalette: Sendable {
  public var canvas: Color
  public var sidebar: Color
  public var surface: Color
  public var slab: Color
  public var text: Color
  public var textMuted: Color
  public var ember: Color
  public var success: Color
  public var hairline: Color
  public var hairlineStrong: Color
  public var promptHairline: Color
  public var sidebarRowSelected: Color
  public var codeSlab: Color
  public var accentForeground: Color

  public static let light = ConsolePalette(
    canvas: Color(hex: 0xF8F6F1),
    sidebar: Color(hex: 0xF1EEE7),
    surface: Color(hex: 0xFFFEFA),
    slab: Color(hex: 0xFFFEFA),
    text: Color(hex: 0x191815),
    textMuted: Color(hex: 0x605B52),
    ember: Color(hex: 0xB54D24),
    success: Color(hex: 0x356D31),
    hairline: Color(red: 48 / 255, green: 36 / 255, blue: 20 / 255).opacity(0.08),
    hairlineStrong: Color(red: 48 / 255, green: 36 / 255, blue: 20 / 255).opacity(0.125),
    promptHairline: Color(hex: 0xB54D24).opacity(0.19),
    sidebarRowSelected: Color(hex: 0xE1DBD0),
    codeSlab: Color(hex: 0xF5F2EB),
    accentForeground: Color(hex: 0xFFFEFA)
  )

  public static let dark = ConsolePalette(
    canvas: Color(hex: 0x131210),
    sidebar: Color(hex: 0x0F0E0C),
    surface: Color(hex: 0x1D1C19),
    slab: Color(hex: 0x22211D),
    text: Color(hex: 0xF0ECE3),
    textMuted: Color(hex: 0xA39D91),
    ember: Color(hex: 0xE07B4C),
    success: Color(hex: 0x6FBE68),
    hairline: Color(red: 1, green: 248 / 255, blue: 235 / 255).opacity(0.07),
    hairlineStrong: Color(red: 1, green: 248 / 255, blue: 235 / 255).opacity(0.105),
    promptHairline: Color(hex: 0xE07B4C).opacity(0.22),
    sidebarRowSelected: Color(hex: 0x262521),
    codeSlab: Color(hex: 0x191815),
    accentForeground: Color(hex: 0x131210)
  )
}

public enum ConsoleShape {
  public static let composerRadius: CGFloat = 20
  public static let sendButtonRadius: CGFloat = 12
  public static let promptRadius: CGFloat = 15
  public static let chipRadius: CGFloat = 10
  public static let markerWidth: CGFloat = 2.5
}

public enum ConsoleFont {
  // Match apps/web (`-apple-system, BlinkMacSystemFont, ...`): native SF Pro on Apple platforms
  // with bundled JetBrains Mono for code and technical labels.
  public static func sans(_ size: CGFloat, weight: Font.Weight = .regular) -> Font {
    .system(size: size, weight: weight, design: .default)
  }

  public static func mono(_ size: CGFloat, weight: Font.Weight = .regular) -> Font {
    .custom(monoPostScriptName(for: weight), size: size)
  }

  private static func monoPostScriptName(for weight: Font.Weight) -> String {
    switch weight {
    case .medium: "JetBrainsMono-Medium"
    case .semibold: "JetBrainsMono-SemiBold"
    case .bold, .heavy, .black: "JetBrainsMono-Bold"
    default: "JetBrainsMono-Regular"
    }
  }
}

extension Color {
  public init(hex: UInt32, alpha: Double = 1) {
    self.init(
      .sRGB,
      red: Double((hex >> 16) & 0xFF) / 255,
      green: Double((hex >> 8) & 0xFF) / 255,
      blue: Double(hex & 0xFF) / 255,
      opacity: alpha
    )
  }
}

public struct ConsoleThemeKey: EnvironmentKey {
  public static let defaultValue = ConsolePalette.light
}

extension EnvironmentValues {
  public var consolePalette: ConsolePalette {
    get { self[ConsoleThemeKey.self] }
    set { self[ConsoleThemeKey.self] = newValue }
  }
}

public enum ConsoleColorSchemePreference: String, CaseIterable, Sendable {
  case system
  case light
  case dark
}

public struct ConsoleRoot<Content: View>: View {
  @Environment(\.colorScheme) private var colorScheme
  var preference: ConsoleColorSchemePreference
  let content: Content

  public init(
    preference: ConsoleColorSchemePreference = .system,
    @ViewBuilder content: () -> Content
  ) {
    self.preference = preference
    self.content = content()
  }

  private var resolvedDark: Bool {
    switch preference {
    case .system: return colorScheme == .dark
    case .light: return false
    case .dark: return true
    }
  }

  public var body: some View {
    let palette = resolvedDark ? ConsolePalette.dark : ConsolePalette.light
    content
      .environment(\.consolePalette, palette)
      .environment(\.colorScheme, resolvedDark ? .dark : .light)
      .preferredColorScheme(preference == .system ? nil : (resolvedDark ? .dark : .light))
      .font(ConsoleFont.sans(13))
      .foregroundStyle(palette.text)
      .background(palette.canvas)
      #if os(iOS)
      .background(WindowInterfaceStyleSync(preference: preference))
      #endif
  }
}

#if os(iOS)
private struct WindowInterfaceStyleSync: UIViewRepresentable {
  var preference: ConsoleColorSchemePreference

  func makeUIView(context: Context) -> UIView {
    let view = UIView(frame: .zero)
    view.isUserInteractionEnabled = false
    view.backgroundColor = .clear
    return view
  }

  func updateUIView(_ uiView: UIView, context: Context) {
    let style: UIUserInterfaceStyle
    switch preference {
    case .system: style = .unspecified
    case .light: style = .light
    case .dark: style = .dark
    }
    DispatchQueue.main.async {
      for scene in UIApplication.shared.connectedScenes {
        guard let windowScene = scene as? UIWindowScene else { continue }
        for window in windowScene.windows {
          if window.overrideUserInterfaceStyle != style {
            window.overrideUserInterfaceStyle = style
          }
        }
      }
    }
  }
}
#endif

public struct BrandMark: View {
  var size: CGFloat = 56
  @Environment(\.colorScheme) private var colorScheme

  public init(size: CGFloat = 56) {
    self.size = size
  }

  public var body: some View {
    let dark = colorScheme == .dark
    let corner = size * 0.22
    ZStack {
      RoundedRectangle(cornerRadius: corner, style: .continuous)
        .fill(dark ? Color(hex: 0x2A2824) : Color(hex: 0x1C1B18))
      if dark {
        RoundedRectangle(cornerRadius: corner, style: .continuous)
          .stroke(Color(hex: 0xF4F0E8).opacity(0.10), lineWidth: size >= 32 ? 1 : 0.75)
      }
      HStack(alignment: .center, spacing: max(1.5, size * 0.08)) {
        Text("μ")
          .font(.system(size: size * 0.54, weight: .semibold, design: .rounded))
          .foregroundStyle(Color(hex: 0xF4F0E8))
          .offset(y: -size * 0.04)
        RoundedRectangle(cornerRadius: max(0.75, size * 0.035), style: .continuous)
          .fill(Color(hex: 0xE07B4C))
          .frame(width: max(1.5, size * 0.11), height: size * 0.34)
          .offset(y: -size * 0.01)
      }
    }
    .frame(width: size, height: size)
  }
}

private struct DuoTrailingClearanceKey: EnvironmentKey {
  static let defaultValue: CGFloat = 0
}

extension EnvironmentValues {
  /// Trailing space reserved for the iPhone Duo side bar. Zero on other devices.
  public var duoTrailingClearance: CGFloat {
    get { self[DuoTrailingClearanceKey.self] }
    set { self[DuoTrailingClearanceKey.self] = newValue }
  }
}

extension View {
  /// Keeps text and controls off the Duo side bar without shrinking the navigation stack.
  public func duoClearSideBar() -> some View {
    modifier(DuoSideBarClearance())
  }
}

private struct DuoSideBarClearance: ViewModifier {
  @State private var leading: CGFloat = 0
  @State private var trailing: CGFloat = 0

  func body(content: Content) -> some View {
    #if os(iOS)
    // Measure the unpadded container. Padding the measured view would shrink
    // the overlap back to zero and drop the inset on the next layout pass.
    ZStack(alignment: .topLeading) {
      DuoEdgeOverlapReader { nextLeading, nextTrailing in
        if abs(nextLeading - leading) > 0.5 { leading = nextLeading }
        if abs(nextTrailing - trailing) > 0.5 { trailing = nextTrailing }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .allowsHitTesting(false)
      content
        .padding(.leading, leading)
        .padding(.trailing, trailing)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    #else
    content
    #endif
  }
}

#if os(iOS)
/// Reports how far this view extends into the window's horizontal safe-area edges.
private struct DuoEdgeOverlapReader: UIViewRepresentable {
  var onChange: (CGFloat, CGFloat) -> Void

  func makeUIView(context: Context) -> ReaderView {
    let view = ReaderView()
    view.onChange = onChange
    view.isUserInteractionEnabled = false
    view.backgroundColor = .clear
    return view
  }

  func updateUIView(_ uiView: ReaderView, context: Context) {
    uiView.onChange = onChange
    uiView.report()
  }

  static func dismantleUIView(_ uiView: ReaderView, coordinator: ()) {
    uiView.onChange = nil
  }

  final class ReaderView: UIView {
    var onChange: ((CGFloat, CGFloat) -> Void)?
    private var lastLeading: CGFloat = -1
    private var lastTrailing: CGFloat = -1

    override func layoutSubviews() {
      super.layoutSubviews()
      report()
    }

    override func didMoveToWindow() {
      super.didMoveToWindow()
      report()
    }

    override func safeAreaInsetsDidChange() {
      super.safeAreaInsetsDidChange()
      report()
    }

    func report() {
      guard let window else { return }
      guard bounds.width > 1, bounds.height > 1 else { return }
      let frame = convert(bounds, to: window)
      // The Duo side bar is a SwiftUI safe area. UIKit's window inset can stay
      // zero, so take the larger of the window and this view.
      let leftInset = max(window.safeAreaInsets.left, safeAreaInsets.left)
      let rightInset = max(window.safeAreaInsets.right, safeAreaInsets.right)
      let safeMinX = window.bounds.minX + leftInset
      let safeMaxX = window.bounds.maxX - rightInset
      let nextLeading = max(0, safeMinX - frame.minX)
      let nextTrailing = max(0, frame.maxX - safeMaxX)
      guard abs(nextLeading - lastLeading) > 0.5 || abs(nextTrailing - lastTrailing) > 0.5 else { return }
      lastLeading = nextLeading
      lastTrailing = nextTrailing
      DispatchQueue.main.async { [weak self] in
        guard let self, self.window != nil else { return }
        self.onChange?(nextLeading, nextTrailing)
      }
    }
  }
}
#endif
