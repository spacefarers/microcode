import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { BOT_INSTRUCTIONS_MAX_LENGTH } from "@t3tools/contracts";
import {
  botGroup,
  isBotThread,
  listBots,
  withBotInstructions,
} from "@t3tools/shared/fork/threadBots";
import { useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { BotIcon } from "lucide-react";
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
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { buildThreadRouteParams } from "../threadRoutes";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { randomUUID } from "../lib/utils";
import { useTeammateView } from "./teammateMode";
import { readThreadShells } from "../state/entities";

type Thread = EnvironmentThreadShell;

/** A bot's thread to edit, or null to name a new bot. */
const useOpen = create<{ open: { thread: Thread | null; key: string; teammate?: boolean } | null }>(
  () => ({
    open: null,
  }),
);

export const openBotInstructions = (thread: Thread) =>
  useOpen.setState({ open: { thread, key: randomUUID() } });

/** Asks for a name and instructions, then opens the new bot's first message. */
export const openNewTeammate = () =>
  useOpen.setState({ open: { thread: null, teammate: true, key: randomUUID() } });

export const openNewBot = () => useOpen.setState({ open: { thread: null, key: randomUUID() } });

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
      {open.thread ? (
        <BotInstructionsDialog thread={open.thread} close={close} />
      ) : (
        <NewBotDialog close={close} teammate={open.teammate === true} />
      )}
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

/**
 * A new bot is a draft in the default project whose first message starts its main thread.
 * A name already taken opens that bot instead, since one name is one bot.
 */
function NewBotDialog({ close, teammate }: { close: () => void; teammate: boolean }) {
  const gt = useGT();
  const router = useRouter();
  const { defaultProjectRef, handleNewThread } = useHandleNewThread();
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const supported = useTeammateView(defaultProjectRef?.environmentId ?? null);
  const group = botGroup(name);
  const create = () => {
    if (!group) return;
    const existing = listBots(readThreadShells()).find((bot) => bot.group.id === group.id);
    if (teammate && !supported) return;
    if (existing && teammate) {
      toastManager.add({ type: "error", title: gt`Choose a name that another bot does not use.` });
      return;
    }
    if (existing) {
      close();
      void router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(
          scopeThreadRef(existing.main.environmentId, existing.main.id),
        ),
      });
      return;
    }
    if (!defaultProjectRef) {
      toastManager.add({ type: "error", title: gt`Add a project to start a bot in` });
      return;
    }
    close();
    void handleNewThread(defaultProjectRef, {
      group: withBotInstructions(teammate ? { ...group, teammate: true } : group, text),
    });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogPopup className="sm:max-w-lg">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            create();
          }}
        >
          <DialogHeader>
            <DialogTitle>{teammate ? gt`New teammate` : gt`New bot`}</DialogTitle>
            <DialogDescription>
              {teammate ? (
                <T>
                  Your first message starts a separate conversation. Your existing bots and their
                  history stay as they are.
                </T>
              ) : (
                <T>
                  A bot is a conversation that hands work to threads of its own. They list under
                  Bots, apart from yours. Its first message starts it.
                </T>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-3">
              <Input
                autoFocus
                aria-label={gt`Bot name`}
                placeholder={gt`Bot name`}
                dir="auto"
                maxLength={80}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <Textarea
                aria-label={gt`Bot instructions`}
                placeholder={gt`What this bot is for (optional)`}
                dir="auto"
                maxLength={BOT_INSTRUCTIONS_MAX_LENGTH}
                rows={6}
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={!group || (teammate && !supported)}>
              {gt({ context: "verb, creates a bot" })`Create`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/** Under a new bot's draft: its first message starts the bot. */
export function DraftBotLine({ name }: { name: string }) {
  const gt = useGT();
  return (
    <p className="mt-2 flex max-w-full items-center justify-center gap-1.5 text-muted-foreground text-sm">
      <BotIcon aria-hidden className="size-4 shrink-0" />
      <span className="min-w-0 truncate">{gt`Starts the bot ${{ name }}`}</span>
    </p>
  );
}

/** The command palette's "New bot…" row. */
export const newBotPaletteItem = (title: string, iconClassName: string) =>
  ({
    kind: "action",
    value: "action:new-bot",
    searchTerms: ["new bot", "bot", "create"],
    title,
    icon: <BotIcon className={iconClassName} />,
    run: async () => openNewBot(),
  }) as const;
