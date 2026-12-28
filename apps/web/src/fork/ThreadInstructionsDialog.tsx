import { useAtomValue } from "@effect/atom-react";
import { THREAD_CUSTOM_INSTRUCTIONS_MAX_LENGTH, type ScopedThreadRef } from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";
import { useState } from "react";
import { create } from "zustand";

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
import { toastManager } from "../components/ui/toast";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { serverEnvironment } from "../state/server";
import { environmentThreadDetails, threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";

interface ThreadInstructionsDialogState {
  readonly ref: ScopedThreadRef | null;
  readonly open: (ref: ScopedThreadRef) => void;
  readonly close: () => void;
}

const useThreadInstructionsDialogStore = create<ThreadInstructionsDialogState>((set) => ({
  ref: null,
  open: (ref) => set({ ref }),
  close: () => set({ ref: null }),
}));

export function openThreadInstructions(ref: ScopedThreadRef): void {
  useThreadInstructionsDialogStore.getState().open(ref);
}

/**
 * Loads full `customInstructions` from the thread detail projection (never from ThreadShell) and
 * saves updates via `thread.metadata.update` with optimistic version checking.
 */
function ThreadInstructionsEditor(props: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const detail = useAtomValue(environmentThreadDetails.quietThreadAtom(props.threadRef));
  const config = appAtomRegistry.get(
    serverEnvironment.configValueAtom(props.threadRef.environmentId),
  );
  const supported = config?.environment.capabilities.threadCustomInstructions === true;
  const thread = detail?.projection.thread ?? null;
  const initialText = thread?.customInstructions ?? "";
  const initialVersion = thread?.customInstructionsVersion ?? 0;
  const [text, setText] = useState(initialText);
  const [saving, setSaving] = useState(false);
  const updateMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });

  const close = () => useThreadInstructionsDialogStore.getState().close();

  const save = async (next: string | null) => {
    if (!supported) {
      toastManager.add({
        type: "warning",
        title: gt`Update server to edit thread instructions`,
        description: gt`This server does not support per-thread custom instructions yet.`,
      });
      return;
    }
    setSaving(true);
    try {
      const result = await updateMetadata({
        environmentId: props.threadRef.environmentId,
        input: {
          threadId: props.threadRef.threadId,
          customInstructions: next,
          expectedCustomInstructionsVersion: initialVersion,
          customInstructionsUpdatedBy: "user",
        },
      });
      if (isAtomCommandInterrupted(result)) return;
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt`Could not save instructions`,
          description: error instanceof Error ? error.message : gt`Try again.`,
        });
        return;
      }
      close();
    } finally {
      setSaving(false);
    }
  };

  return (
    <DialogPopup>
      <DialogHeader>
        <DialogTitle>{gt`Thread instructions`}</DialogTitle>
        <DialogDescription>
          {gt`Standing guidance for this thread. Both you and this thread's agent can update it.`}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-2">
          {!supported ? (
            <p className="text-xs text-warning-foreground">
              {gt`Update this server to save per-thread custom instructions.`}
            </p>
          ) : null}
          <Textarea
            rows={12}
            maxLength={THREAD_CUSTOM_INSTRUCTIONS_MAX_LENGTH}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={gt`Add durable preferences, responsibilities, key paths, or recurring rules…`}
            disabled={saving || thread === null}
            autoFocus
          />
          {text.length > 2_000 ? (
            <p className="text-right font-mono text-2xs tabular-nums text-muted-foreground">
              {text.length} / {THREAD_CUSTOM_INSTRUCTIONS_MAX_LENGTH}
            </p>
          ) : null}
        </div>
      </DialogPanel>
      <DialogFooter>
        {initialText !== "" ? (
          <Button
            variant="ghost"
            onClick={() => void save(null)}
            disabled={saving || !supported}
            className="me-auto"
          >
            {gt`Clear`}
          </Button>
        ) : null}
        <Button variant="outline" onClick={close} disabled={saving}>
          {gt`Cancel`}
        </Button>
        <Button
          onClick={() => void save(text.trim() === "" ? null : text)}
          disabled={saving || thread === null || !supported}
        >
          {gt`Save`}
        </Button>
      </DialogFooter>
    </DialogPopup>
  );
}

export function ThreadInstructionsDialogHost() {
  const ref = useThreadInstructionsDialogStore((state) => state.ref);
  return (
    <Dialog
      open={ref !== null}
      onOpenChange={(open) => !open && useThreadInstructionsDialogStore.getState().close()}
    >
      {ref !== null ? (
        <ThreadInstructionsEditor key={`${ref.environmentId}:${ref.threadId}`} threadRef={ref} />
      ) : null}
    </Dialog>
  );
}
