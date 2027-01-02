import { useAtomValue } from "@effect/atom-react";
import { THREAD_CUSTOM_INSTRUCTIONS_MAX_LENGTH } from "@t3tools/contracts/orchestrationV2";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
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

function ThreadInstructionsForm(props: {
  readonly threadRef: ScopedThreadRef;
  readonly initialText: string;
  readonly initialVersion: number;
  readonly supported: boolean;
}) {
  const gt = useGT();
  const [text, setText] = useState(props.initialText);
  const [saving, setSaving] = useState(false);
  const updateMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });

  const close = () => useThreadInstructionsDialogStore.getState().close();

  const save = async (next: string | null) => {
    if (!props.supported) {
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
          expectedCustomInstructionsVersion: props.initialVersion,
          customInstructionsUpdatedBy: "user",
        },
      });
      if (isAtomCommandInterrupted(result)) {
        setSaving(false);
        return;
      }
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt`Could not save instructions`,
          description: error instanceof Error ? error.message : gt`Try again.`,
        });
        setSaving(false);
        return;
      }
      setSaving(false);
      close();
    } catch (error) {
      setSaving(false);
      throw error;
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
          {!props.supported ? (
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
            disabled={saving}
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
        {props.initialText !== "" ? (
          <Button
            variant="ghost"
            onClick={() => void save(null)}
            disabled={saving || !props.supported}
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
          disabled={saving || !props.supported}
        >
          {gt`Save`}
        </Button>
      </DialogFooter>
    </DialogPopup>
  );
}

/**
 * Loads full `customInstructions` from the thread detail projection (never from ThreadShell) and
 * mounts the form only once loaded so initial textarea state never locks to an empty string.
 */
function ThreadInstructionsEditor(props: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const detail = useAtomValue(environmentThreadDetails.quietThreadAtom(props.threadRef));
  const config = useAtomValue(serverEnvironment.configValueAtom(props.threadRef.environmentId));
  const supported = config?.environment.capabilities.threadCustomInstructions === true;
  const thread = detail?.projection.thread ?? null;
  const close = () => useThreadInstructionsDialogStore.getState().close();

  if (thread === null) {
    return (
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt`Thread instructions`}</DialogTitle>
          <DialogDescription>{gt`Loading thread instructions…`}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            {gt`Cancel`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    );
  }

  const version = thread.customInstructionsVersion ?? 0;
  return (
    <ThreadInstructionsForm
      key={`${props.threadRef.environmentId}:${props.threadRef.threadId}:${version}`}
      threadRef={props.threadRef}
      initialText={thread.customInstructions ?? ""}
      initialVersion={version}
      supported={supported}
    />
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
