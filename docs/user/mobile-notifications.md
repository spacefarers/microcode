# Mobile notifications

Bots can reach your iPhone when they need you and you are away from your computer. Live Activities and home-screen widgets show what your agents are doing.

<!-- microcode -->

> Push notifications need APNs configured on your relay as well as the TestFlight build (see [Getting started](../../MICROCODE.md#getting-started)). There is no Android build.

## Prerequisites

- Sign in to **Microcode Connect** on both your phone and host machine (direct/Tailscale connections alone do not deliver background push notifications).
- For Live Activities and widgets, enable **Publish agent activity** in **Settings → Sharing & access** on the host. Bots do not need it.
- Enable **Device Notifications** in **Settings → Notifications** on mobile.

## Bots <!-- microcode -->

Only bots notify you. Your other threads, and the threads a bot starts, show their status in the app; the bot tells you when something in them needs you. To hear from every thread as well, choose **Every thread** under **Who may notify you**.

| What happened                      | You are at a computer              | You are away          |
| ---------------------------------- | ---------------------------------- | --------------------- |
| A result, progress                 | In the app                         | In the app            |
| A bot has a question               | In the app                         | One push              |
| A decision that cannot wait (page) | On the computer first, then a page | A page, straight away |

- **At a computer** means that you used its keyboard or mouse in the last 3 minutes, in any app, with Microcode running and the screen unlocked. On a Mac, closing the window keeps Microcode running in the Dock; quitting it counts as leaving.
- **When you leave** with questions open, you get one push for all of them after a minute.
- **A page** sounds again after 1, 2, 4 and 8 minutes until you answer it or tap **Got it**. It says what the bot needs, why now, and what the bot does if nobody answers in time. Then it stops and stays on your lock screen, and the bot takes the safe step it named.
- **Questions stay open** until you answer them, dismiss them, or the bot closes them because they no longer matter. Writing about something else closes nothing. The bot reads your message and closes the question it answers. Any older unanswered question stays reachable as a one-line link at the end of the bot's conversation (hidden while the bot handles your reply); click or tap it to jump back to the question, or choose **Dismiss** there or **Dismiss open questions** in the bot's menu, and the bot drops the work that waited on it.
- **Answering**: hold the notification and choose **Reply**, or a number for one of the listed choices. Both ask for Face ID. Approvals open the app. Answering on any device clears the notification on the others. If the app was closed by swiping it away, the notification changes to "Settled" instead.
- **Limits**: a question is never pushed twice. If you don't answer, the bot asks once more later. At most 6 pages a day may sound, and a bot's next page within 10 minutes of its last arrives as an ordinary push unless you answered.

A page gets through Focus when Focus allows Time Sensitive Notifications for Microcode. It makes no sound while the ringer is off.

To change one bot, open its menu and choose **Notifications**: only in the app, push, or push and page, and a mute for that bot. **Settings → Threads → Bot notifications** (on a phone, **Settings → Notifications**) sets the default, mutes all bots, and hides the question's text from the push, which otherwise passes through Apple.

A bot reaches you only from a machine that is awake and signed in to Microcode Connect. The timings above are under `botNotifications` in the server's `settings.json`, such as `idleSeconds` and `pageGapsSeconds`.

## Live updates and widgets

- **Live progress**: Enable **Live Activity Updates** (iOS), **Agent Live Updates** (Android 16+, check **Live Update Settings** if missing), or **Ongoing Agent Activity** (older Android). Finished results stay visible for up to 15 minutes.
- **Silent live updates (Android 8+)**: Keep **Ongoing agent activity** on and disable **Agent alerts** in Android system notification settings.
- **iOS widget**: Add the **Agent Activity** widget to your Home Screen or Lock Screen (refreshes when you open Microcode; marks unfinished work stale after 10 minutes).

## Notes

- While the app is open on your phone, only a page makes a sound, and the thread on screen shows no notification.
- Force-stopping Microcode in Android system Settings pauses push delivery until you reopen the app.
