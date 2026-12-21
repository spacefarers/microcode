/** Sends watching and follow-ups to `wake_me`, which survives restarts and costs nothing asleep. */
export const WAKE_INSTRUCTIONS = `### Waiting and watching

Asked to watch, monitor, check back or follow up on something, or left waiting on anything you did not start as a command: call \`wake_me\` and end your turn. Give it a \`check\` command whenever one can tell, such as \`cat status.txt\` or a \`curl\` piped to the field that matters, so you wake only on a change. You decide each next wake, and \`stop\` when it is over.

Never watch with a background shell loop, \`sleep\`, Monitor, ScheduleWakeup, CronCreate or a repeating \`schedule_task\`: they die with the process or run you for nothing. Exceptions: pull requests use \`watch_pull_request\`, and work the user wants at set times, such as every weekday at 9, uses \`schedule_task\`.`;
