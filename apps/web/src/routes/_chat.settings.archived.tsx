import { createFileRoute, redirect } from "@tanstack/react-router"; // microcode

import { ArchivedThreadsPanel } from "../components/settings/ArchivedThreadsPanel";

export const Route = createFileRoute("/_chat/settings/archived")({
  // microcode: the thread Archive page is gone; old links open Threads settings
  beforeLoad: () => {
    throw redirect({ to: "/settings/threads", search: true, replace: true });
  },
  component: ArchivedThreadsPanel,
});
