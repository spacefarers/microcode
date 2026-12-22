import ExpoNotifications
import UIKit
import UserNotifications

/// Named in packages/shared/src/fork/botPush.ts; nativeModuleIdentity.test.ts keeps them in step.
private enum BotAction {
  static let reply = "bot_reply"
  static let seen = "bot_seen"
  static let choice = "bot_choice_"
}

/// Sends the answers iOS collects on a bot's notification. Expo's JavaScript cannot: it does not
/// run in an app that was closed, and iOS may suspend it before a request ends.
final class BotReplyDelegate: NotificationDelegate {
  static let shared = BotReplyDelegate()

  func didReceive(
    _ response: UNNotificationResponse,
    completionHandler: @escaping () -> Void
  ) -> Bool {
    let push = BotPush(response.notification.request)
    let reply: BotReply
    switch response.actionIdentifier {
    case BotAction.reply:
      let text = (response as? UNTextInputNotificationResponse)?.userText ?? ""
      if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return true }
      reply = BotReply(action: "reply", text: text)
    case BotAction.seen:
      reply = BotReply(action: "seen")
    case let action where action.hasPrefix(BotAction.choice):
      reply = BotReply(action: "choice", choice: Int(action.dropFirst(BotAction.choice.count)))
    case UNNotificationDefaultActionIdentifier where push.data["kind"] == "page":
      send(BotReply(action: "seen"), to: push, whileOpening: true)
      return false
    default:
      return false
    }
    send(reply, to: push, whileOpening: false)
    return true
  }

  func didReceive(
    _ userInfo: [AnyHashable: Any],
    completionHandler: @escaping (UIBackgroundFetchResult) -> Void
  ) -> Bool {
    let data = BotPush.data(userInfo)
    guard data["kind"] == "answered", let id = data["notificationId"] else { return false }
    Task { @MainActor in
      let center = UNUserNotificationCenter.current()
      center.removeDeliveredNotifications(withIdentifiers: [id])
      // This push shows under the same id, and iOS may list it only after it wakes the app.
      try? await Task.sleep(for: .seconds(1))
      center.removeDeliveredNotifications(withIdentifiers: [id])
      completionHandler(.newData)
    }
    return true
  }

  // iOS calls notification delegates on the main thread, and may suspend the app on return, so
  // the background task starts before this does.
  private func send(_ reply: BotReply, to push: BotPush, whileOpening: Bool) {
    MainActor.assumeIsolated {
      BotReplySender().send(reply, to: push, whileOpening: whileOpening)
    }
  }
}

private struct BotPush: Sendable {
  /// The push's apns-collapse-id.
  let id: String
  let title: String
  let threadIdentifier: String
  let data: [String: String]

  init(_ request: UNNotificationRequest) {
    id = request.identifier
    title = request.content.title
    threadIdentifier = request.content.threadIdentifier
    data = Self.data(request.content.userInfo)
  }

  /// BotPushData, which the relay puts under `body` because Expo reads it there.
  static func data(_ userInfo: [AnyHashable: Any]) -> [String: String] {
    (userInfo["body"] as? [String: Any] ?? [:]).compactMapValues { $0 as? String }
  }
}

/// BotPushReply. A retry keeps the id, so the server counts it once.
private struct BotReply: Encodable, Sendable {
  let id: String
  let action: String
  let text: String?
  let choice: Int?

  init(action: String, text: String? = nil, choice: Int? = nil) {
    id = UUID().uuidString
    self.action = action
    self.text = text
    self.choice = choice
  }
}

@MainActor
private final class BotReplySender {
  private enum Outcome {
    case accepted
    case closed
    case failed
  }

  // iOS gives a closed app about 30 seconds, which two attempts and a notification must fit in.
  private static let session: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = 12
    configuration.timeoutIntervalForResource = 12
    return URLSession(configuration: configuration)
  }()

  private var backgroundTask = UIBackgroundTaskIdentifier.invalid

  func send(_ reply: BotReply, to push: BotPush, whileOpening: Bool) {
    let work = Task {
      let outcome = await self.post(reply, to: push)
      await self.report(outcome, reply, push, whileOpening: whileOpening)
      self.endBackgroundTask()
    }
    // A cancelled request fails at once, so the person still hears that it was not sent.
    backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "Bot reply") {
      work.cancel()
    }
  }

  private func endBackgroundTask() {
    guard backgroundTask != .invalid else { return }
    UIApplication.shared.endBackgroundTask(backgroundTask)
    backgroundTask = .invalid
  }

  private func post(_ reply: BotReply, to push: BotPush) async -> Outcome {
    guard let url = push.data["replyUrl"].flatMap(URL.init(string:)),
      url.scheme?.lowercased() == "https",
      let body = try? JSONEncoder().encode(reply)
    else { return .failed }
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = body
    for attempt in 1...2 {
      if attempt > 1 { try? await Task.sleep(for: .seconds(1)) }
      let response = try? await Self.session.data(for: request).1
      switch (response as? HTTPURLResponse)?.statusCode {
      // Only the bot's own server answers with these. Anything else, such as a relay that cannot
      // reach it, means that nobody read the reply.
      case 200: return .accepted
      case 409: return .closed
      default: continue
      }
    }
    return .failed
  }

  private func report(
    _ outcome: Outcome,
    _ reply: BotReply,
    _ push: BotPush,
    whileOpening: Bool
  ) async {
    if outcome != .failed {
      UNUserNotificationCenter.current()
        .removeDeliveredNotifications(withIdentifiers: [push.id])
    }
    let silences = reply.action == "seen"
    switch outcome {
    case .accepted: return
    case .closed where silences: return
    case .closed: await notify(reply.text == nil ? .closed : .closedNotSent, reply, push, quiet: true)
    case .failed where whileOpening: return
    case .failed: await notify(silences ? .notSilenced : .notSent, reply, push, quiet: false)
    }
  }

  /// Tells the person what became of the reply, with their words in it. A tap opens the thread.
  private func notify(
    _ title: BotReplyText,
    _ reply: BotReply,
    _ push: BotPush,
    quiet: Bool
  ) async {
    let content = UNMutableNotificationContent()
    content.title = title.translated
    content.subtitle = push.title
    content.body = reply.text ?? reply.choice.map(String.init) ?? ""
    content.threadIdentifier = push.threadIdentifier
    content.interruptionLevel = quiet ? .passive : .active
    content.sound = quiet ? nil : .default
    content.userInfo = [
      "kind": "unsent",
      "deepLink": push.data["deepLink"] ?? "",
      "environmentId": push.data["environmentId"] ?? "",
      "threadId": push.data["threadId"] ?? "",
      "text": reply.text ?? "",
    ]
    let request = UNNotificationRequest(identifier: reply.id, content: content, trigger: nil)
    try? await UNUserNotificationCenter.current().add(request)
  }
}
