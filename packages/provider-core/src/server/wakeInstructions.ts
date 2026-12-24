const WAIT = `### Waiting and watching

Asked to watch, monitor, check back or follow up on something, or left waiting on anything you did not start as a command: call \`wake_me\` and end your turn. Give it a \`check\` command whenever one can tell, such as \`cat status.txt\` or a \`curl\` piped to the field that matters, so you wake only on a change. You decide each next wake, and \`stop\` when it is over.`;

/** Sends all waiting, and all work that repeats, to `wake_me`: it survives restarts and costs nothing asleep. */
export const WAKE_INSTRUCTIONS = `${WAIT}

Work the user wants at a set time or again and again, such as every weekday at 9, is yours to wake for too: nothing else repeats it. Set \`at\` to the next time, and each time you wake, do the work and set the one after before you end your turn. Put the whole job in \`note\`, with when it repeats, because this conversation may be compacted before then. A thread has one wake, so if this one already waits for something else, \`t3_thread_launch\` a thread for the job.

Never watch or repeat with a background shell loop, \`sleep\`, Monitor, ScheduleWakeup or CronCreate: they die with the process or run you for nothing. Exception: pull requests use \`watch_pull_request\`.`;

/**
 * The text of conversations from when there was still a scheduling tool. They keep it, byte for
 * byte, because a changed prompt loses their cache.
 */
export const WAKE_INSTRUCTIONS_WITH_SCHEDULING = `${WAIT}

Never watch with a background shell loop, \`sleep\`, Monitor, ScheduleWakeup, CronCreate or a repeating \`schedule_task\`: they die with the process or run you for nothing. Exceptions: pull requests use \`watch_pull_request\`, and work the user wants at set times, such as every weekday at 9, uses \`schedule_task\`.`;

/** What to do when asked only to schedule work, in each of the two texts above. */
export const SCHEDULE_ONLY = "set the first `wake_me` without doing the work yet";
export const SCHEDULE_ONLY_WITH_SCHEDULING = "`schedule_task` without running its prompt";
