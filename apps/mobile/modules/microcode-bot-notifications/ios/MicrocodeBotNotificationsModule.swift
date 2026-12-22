import ExpoModulesCore
import ExpoNotifications

public final class MicrocodeBotNotificationsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("MicrocodeBotNotifications")

    Function("setText") { (text: [String: String]) in
      BotReplyText.save(text)
    }
  }
}

public final class MicrocodeBotNotificationsSubscriber: ExpoAppDelegateSubscriber {
  // Before launch ends: iOS delivers the action that started the app right after it.
  public func subscriberDidRegister() {
    NotificationCenterManager.shared.addDelegate(BotReplyDelegate.shared)
  }
}
