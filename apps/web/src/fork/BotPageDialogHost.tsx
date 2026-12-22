import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { quotedAnswer } from "@t3tools/shared/fork/botPush";
import { useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { create } from "zustand";

import { DialogWindow } from "../components/DialogWindow";
import { toastManager } from "../components/ui/toast";
import { newMessageId } from "../lib/utils";
import { readThreadShell } from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import { startComposerTurn } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { BotPageDialog } from "./BotPageDialog";
import { acknowledgeBotPage, type OpenBotPage, openBotPagesAtom } from "./botPages";

/** Pages this window is done with: opened, or dealt with before the server says so. */
const usePutAway = create<{ keys: ReadonlySet<string> }>(() => ({ keys: new Set() }));
const putAway = (key: string) =>
  usePutAway.setState(({ keys }) => ({ keys: new Set([...keys, key]) }));

/** Shows the oldest urgent ask; the next one follows it. */
export function BotPageDialogHost() {
  const pages = useAtomValue(openBotPagesAtom);
  const away = usePutAway((state) => state.keys);
  const waiting = pages.filter(({ key }) => !away.has(key));
  const [first] = waiting;
  if (!first) return null;
  return (
    <DialogWindow key={first.key} onWindowClosed={() => {}}>
      <ConnectedBotPageDialog open={first} more={waiting.length - 1} />
    </DialogWindow>
  );
}

function ConnectedBotPageDialog({ open, more }: { open: OpenBotPage; more: number }) {
  const { key, environmentId, threadId, page } = open;
  const gt = useGT();
  const m = useMessages();
  const router = useRouter();
  const canAnswer = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const startTurn = useOrchestrationCommand(startComposerTurn, { reportFailure: false });
  const acknowledge = useAtomCommand(acknowledgeBotPage, { reportFailure: false });
  const threadRef = scopeThreadRef(environmentId, threadId);

  const finish = (title: string, result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Success") return putAway(key);
    toastManager.add({
      type: "error",
      title,
      description:
        thrownErrorMessage(squashAtomCommandFailure(result), m) ??
        gt`Check the connection and try again.`,
    });
  };

  return (
    <BotPageDialog
      open={open}
      more={more}
      canAnswer={canAnswer}
      onAnswer={async (text) => {
        const thread = readThreadShell(threadRef);
        if (!thread) return;
        finish(
          gt`Could not send your answer`,
          await startTurn({
            environmentId,
            input: {
              threadId,
              message: {
                messageId: newMessageId(),
                role: "user",
                text: quotedAnswer(page.question, text),
                attachments: [],
              },
              runtimeMode: thread.runtimeMode,
              interactionMode: thread.interactionMode,
              dispatchMode: "auto",
              createdAt: new Date().toISOString(),
            },
          }),
        );
      }}
      onSilence={async () =>
        finish(
          gt`Could not silence this`,
          await acknowledge({ environmentId, input: { threadId, at: page.at } }),
        )
      }
      onOpen={() => {
        putAway(key);
        // Reading it here is having seen it, as tapping it on the phone is.
        void acknowledge({ environmentId, input: { threadId, at: page.at } });
        void router.navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(threadRef),
        });
      }}
    />
  );
}
