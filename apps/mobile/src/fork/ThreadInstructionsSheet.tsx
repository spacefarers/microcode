import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { THREAD_CUSTOM_INSTRUCTIONS_MAX_LENGTH } from "@t3tools/contracts/orchestrationV2";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText, AppTextInput } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { FitSheet } from "../components/ui/FitSheet";
import { SheetHeader } from "../components/ui/SheetHeader";
import { serverEnvironment } from "../state/server";
import { environmentThreadDetails, threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";

export type ThreadInstructionsSheetProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly threadId: string;
}>;

function ThreadInstructionsForm(props: {
  readonly threadRef: ReturnType<typeof scopeThreadRef>;
  readonly initialText: string;
  readonly initialVersion: number;
  readonly supported: boolean;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const [text, setText] = useState(props.initialText);
  const [saving, setSaving] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const updateMetadata = useAtomCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });

  const save = async (next: string | null) => {
    if (!props.supported) {
      setErrorText(gt`Update this server to save per-thread custom instructions.`);
      return;
    }
    setSaving(true);
    setErrorText(null);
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
        let message = gt`Could not save instructions.`;
        if (error instanceof Error) message = error.message;
        setErrorText(message);
        setSaving(false);
        return;
      }
      setSaving(false);
      navigation.goBack();
    } catch (error) {
      setSaving(false);
      throw error;
    }
  };

  return (
    <FitSheet
      header={
        <SheetHeader
          title={gt`Instructions`}
          onCancel={() => navigation.goBack()}
          dismissDisabled={saving}
          confirm={{
            label: gt`Save`,
            onPress: () => void save(text.trim() === "" ? null : text),
            disabled: saving || !props.supported,
            loading: saving,
          }}
        />
      }
    >
      <View className="gap-3 pb-4">
        <AppText className="text-sm text-foreground-muted">
          {gt`Standing guidance for this thread. Both you and this thread's agent can update it.`}
        </AppText>
        {!props.supported ? (
          <AppText className="text-xs text-warning-foreground">
            {gt`Update this server to save per-thread custom instructions.`}
          </AppText>
        ) : null}
        {errorText !== null ? (
          <AppText className="text-xs text-danger-foreground">{errorText}</AppText>
        ) : null}
        <AppTextInput
          multiline
          maxLength={THREAD_CUSTOM_INSTRUCTIONS_MAX_LENGTH}
          value={text}
          onChangeText={setText}
          placeholder={gt`Add durable preferences, responsibilities, key paths, or recurring rules…`}
          editable={!saving}
          className="min-h-40 rounded-lg border border-border bg-input px-3 py-2.5 text-sm text-foreground"
          style={{ textAlignVertical: "top" }}
        />
        {text.length > 2_000 ? (
          <AppText className="text-right font-mono text-xs tabular-nums text-foreground-muted">
            {text.length} / {THREAD_CUSTOM_INSTRUCTIONS_MAX_LENGTH}
          </AppText>
        ) : null}
        {props.initialText !== "" ? (
          <Button
            label={gt`Clear`}
            tone="text"
            disabled={saving || !props.supported}
            onPress={() => void save(null)}
          />
        ) : null}
      </View>
    </FitSheet>
  );
}

/**
 * Mobile sheet for viewing/editing any thread's standing `customInstructions`.
 * Loads full text from the thread detail projection (never from ThreadShell) and mounts the form
 * only once loaded so initial input state never locks to an empty string.
 */
export function ThreadInstructionsSheet({ route }: ThreadInstructionsSheetProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const ref = scopeThreadRef(
    EnvironmentId.make(route.params.environmentId),
    ThreadId.make(route.params.threadId),
  );
  const detail = useAtomValue(environmentThreadDetails.quietThreadAtom(ref));
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(ref.environmentId));
  const supported = serverConfig?.environment.capabilities.threadCustomInstructions === true;
  const thread = detail?.projection.thread ?? null;

  if (thread === null) {
    return (
      <FitSheet
        header={<SheetHeader title={gt`Instructions`} onCancel={() => navigation.goBack()} />}
      >
        <View className="pb-4">
          <AppText className="text-sm text-foreground-muted">
            {gt`Loading thread instructions…`}
          </AppText>
        </View>
      </FitSheet>
    );
  }

  const version = thread.customInstructionsVersion ?? 0;
  return (
    <ThreadInstructionsForm
      key={`${ref.environmentId}:${ref.threadId}:${version}`}
      threadRef={ref}
      initialText={thread.customInstructions ?? ""}
      initialVersion={version}
      supported={supported}
    />
  );
}
