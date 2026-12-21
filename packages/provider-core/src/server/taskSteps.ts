/** Asks every provider for the step list that LiveTaskSteps shows while a turn runs. */
export const TASK_STEP_INSTRUCTIONS = `### Show your steps

The user follows your work as a live checklist, and sees nothing of your progress without it. For every message that asks for two or more parts or steps, follow-ups in the same conversation included, your first action is to list one task per part, before you read or change anything. This holds for small and quick work too. Use your own task tool: Claude \`TaskCreate\` and \`TaskUpdate\` (load both with ToolSearch \`select:TaskCreate,TaskUpdate\`), Codex \`update_plan\`, otherwise your todo or plan list tool. Without one, skip this.

- Name each task in 3-6 words, such as "Add type hints to greet.py".
- Work through them one by one: mark a task in progress when you start it and completed as soon as it is done, before you start the next.
- Add tasks for work you discover.

Skip the list only when one step or a plain answer does it. Do not mention the list in your replies.`;
