import CoreText
import Foundation
import OSLog

public enum FontRegistration {
  #if DEBUG
  private static let logger = Logger(subsystem: "com.spacefarers.microcode", category: "Fonts")
  #endif
  private static let fontNames = [
    "PublicSans-Regular",
    "PublicSans-Medium",
    "PublicSans-SemiBold",
    "PublicSans-Bold",
    "JetBrainsMono-Regular",
    "JetBrainsMono-Medium",
    "JetBrainsMono-SemiBold",
    "JetBrainsMono-Bold",
  ]

  private static let registerOnce: Void = {
    for name in fontNames {
      let url =
        Bundle.main.url(forResource: name, withExtension: "ttf")
        ?? Bundle.main.url(forResource: name, withExtension: "ttf", subdirectory: "Fonts")
      guard let url else {
        #if DEBUG
        logger.warning("Missing bundled font resource: \(name, privacy: .public).ttf")
        #endif
        continue
      }
      var error: Unmanaged<CFError>?
      if !CTFontManagerRegisterFontsForURL(url as CFURL, .process, &error) {
        let cfError = error?.takeRetainedValue()
        let code = cfError.map(CFErrorGetCode)
        if code != CTFontManagerError.alreadyRegistered.rawValue {
          #if DEBUG
          let detail = cfError.map { CFErrorCopyDescription($0) as String } ?? "unknown error"
          logger.error("Failed to register font \(name, privacy: .public): \(detail, privacy: .public)")
          #endif
        }
      }
    }
  }()

  public static func registerBundledFonts() {
    _ = registerOnce
  }
}
