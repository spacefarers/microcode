import type { ThreadGroup } from "@t3tools/contracts";
import { asBotGroup } from "@t3tools/shared/fork/threadBots";
import { T } from "gt-react";
import { BotIcon } from "lucide-react";

import { useSetThreadGroups } from "../components/ThreadGroupDialog";
import { MenuItem } from "../components/ui/menu";
import { readThreadShells } from "../state/entities";

/** A group's way back to being a bot after "Make a regular group", instructions included. */
export function TurnIntoBotMenuItem(props: { group: ThreadGroup; disabled: boolean }) {
  const setThreadGroups = useSetThreadGroups();
  return (
    <MenuItem
      disabled={props.disabled}
      onClick={() =>
        void setThreadGroups(
          readThreadShells().flatMap((thread) =>
            thread.group?.id === props.group.id
              ? [{ thread, group: asBotGroup(thread.group) }]
              : [],
          ),
        )
      }
    >
      <BotIcon />
      <T>Turn into bot</T>
    </MenuItem>
  );
}
