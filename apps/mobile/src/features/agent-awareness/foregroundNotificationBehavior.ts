import type { Notification, NotificationBehavior } from "expo-notifications";

import { botForegroundBehavior } from "../../fork/botNotifications"; // microcode
import { extractAgentNotificationDeepLink } from "./notificationPayload";

const SHOW: NotificationBehavior = {
  shouldShowBanner: true,
  shouldShowList: true,
  shouldPlaySound: true,
  shouldSetBadge: false,
};

const SUPPRESS: NotificationBehavior = {
  shouldShowBanner: false,
  shouldShowList: false,
  shouldPlaySound: false,
  shouldSetBadge: false,
};

export function foregroundNotificationBehavior(
  notification: Notification,
  deepLinkOnScreen: string | null,
): NotificationBehavior {
  const target = extractAgentNotificationDeepLink({ notification });
  const onScreen = target !== null && target === deepLinkOnScreen;
  const bot = botForegroundBehavior(notification, onScreen); // microcode
  if (bot !== null) return bot; // microcode
  if (onScreen) {
    return SUPPRESS;
  }
  return SHOW;
}
