import Foundation

/// The app's JavaScript may not run when a reply fails, so it saves its translations here first.
enum BotReplyText: String {
  case notSent
  case closed
  case closedNotSent
  case notSilenced

  private static let defaultsKey = "microcode.bot-reply-text"

  static func save(_ text: [String: String]) {
    UserDefaults.standard.set(text, forKey: defaultsKey)
  }

  var translated: String {
    let saved = UserDefaults.standard.dictionary(forKey: Self.defaultsKey)
    return saved?[rawValue] as? String ?? english
  }

  private var english: String {
    switch self {
    case .notSent: "Reply not sent"
    case .closed: "Already answered or withdrawn"
    case .closedNotSent: "Already answered or withdrawn. Your reply was not sent"
    case .notSilenced: "Not silenced. It may sound again"
    }
  }
}
