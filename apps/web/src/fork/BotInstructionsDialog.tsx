import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { BOT_INSTRUCTIONS_MAX_LENGTH } from "@t3tools/contracts";
import { isBotThread, listBots, withBotInstructions } from "@t3tools/shared/fork/threadBots";
import { T, useGT } from "gt-react";
import { useState } from "react";
import { create } from "zustand";

import { DialogWindow } from "../components/DialogWindow";
import { useSetThreadGroups } from "../components/ThreadGroupDialog";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Textarea } from "../components/ui/textarea";
import { randomUUID } from "../lib/utils";
import { readThreadShells } from "../state/entities";

type Thread = EnvironmentThreadShell;

const useOpen = create<{ open: { thread: Thread; key: string } | null }>(() => ({ open: null }));

export const openBotInstructions = (thread: Thread) =>
  useOpen.setState({ open: { thread, key: randomUUID() } });

/** Whether the thread is a bot's own conversation, the one its instructions go to. */
export const isBotMainThread = (thread: Thread) =>
  isBotThread(thread) &&
  listBots(readThreadShells()).some(
    ({ main }) => main.id === thread.id && main.environmentId === thread.environmentId,
  );

export function BotInstructionsDialogHost() {
  const open = useOpen((state) => state.open);
  if (!open) return null;
  const close = () => {
    if (useOpen.getState().open === open) useOpen.setState({ open: null });
  };
  return (
    <DialogWindow key={open.key} onWindowClosed={close}>
      <BotInstructionsDialog thread={open.thread} close={close} />
    </DialogWindow>
  );
}

function BotInstructionsDialog({ thread, close }: { thread: Thread; close: () => void }) {
  const gt = useGT();
  const setGroups = useSetThreadGroups();
  const [text, setText] = useState(thread.group?.instructions ?? "");
  const [busy, setBusy] = useState(false);
  const { group } = thread;
  if (!group) return null;
  const save = async () => {
    if (busy) return;
    setBusy(true);
    const failed = await setGroups([{ thread, group: withBotInstructions(group, text) }]);
    if (failed.length === 0) close();
    else setBusy(false);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogPopup className="sm:max-w-lg">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>{gt`Instructions for ${{ bot: group.name }}`}</DialogTitle>
            <DialogDescription>
              <T>What this bot is for. It already hands work to its own threads.</T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <Textarea
              autoFocus
              aria-label={gt`Bot instructions`}
              dir="auto"
              maxLength={BOT_INSTRUCTIONS_MAX_LENGTH}
              rows={8}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={busy}>
              {gt`Save`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
