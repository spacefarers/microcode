import { wokenNote } from "@t3tools/shared/fork/threadWake";
import { useGT } from "gt-react";
import { AlarmClockIcon } from "lucide-react";

import { TimelineSystemDivider } from "../components/chat/TimelineSystemDivider";

/** Where a sleeping agent woke itself, and what it had been waiting for. */
export function WokeUpRow({ message }: { readonly message: Parameters<typeof wokenNote>[0] }) {
  const gt = useGT();
  return (
    <TimelineSystemDivider icon={AlarmClockIcon} label={gt`Woke up`} detail={wokenNote(message)} />
  );
}
