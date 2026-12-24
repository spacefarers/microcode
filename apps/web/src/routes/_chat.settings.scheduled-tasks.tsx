import { createFileRoute, redirect } from "@tanstack/react-router"; // microcode
import { validateScheduledTasksSearch } from "../components/settings/scheduledTasksSettings.logic";

import { ScheduledTasksSettings } from "../components/settings/ScheduledTasksSettings";

function SettingsScheduledTasksRoute() {
  const target = Route.useSearch();
  return <ScheduledTasksSettings {...target} />;
}

export const Route = createFileRoute("/_chat/settings/scheduled-tasks")({
  validateSearch: validateScheduledTasksSearch,
  // microcode: there are no scheduled tasks; agents wake themselves. Old links open Threads settings
  beforeLoad: () => {
    throw redirect({ to: "/settings/threads", search: {}, replace: true });
  },
  component: SettingsScheduledTasksRoute,
});
