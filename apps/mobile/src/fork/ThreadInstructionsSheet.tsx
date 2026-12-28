import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId, THREAD_CUSTOM_INSTRUCTIONS_MAX_LENGTH, ThreadId } from "@t3tools/contracts";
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

/**
 * Mobile sheet for viewing/editing any thread's standing `customInstructions`.
 * Loads full text from the thread detail projection (never from ThreadShell).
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
  const initialText = thread?.customInstructions ?? "";
  const initialVersion = thread?.customInstructionsVersion ?? 0;
  const [text, setText] = useState(initialText);
  const [saving, setSaving] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const updateMetadata = useAtomCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });

  const save = async (next: string | null) => {
    if (!supported) {
      setErrorText(gt`Update this server to save per-thread custom instructions.`);
      return;
    }
    setSaving(true);
    setErrorText(null);
    try {
      const result = await updateMetadata({
        environmentId: ref.environmentId,
        input: {
          threadId: ref.threadId,
          customInstructions: next,
          expectedCustomInstructionsVersion: initialVersion,
          customInstructionsUpdatedBy: "user",
        },
      });
      if (isAtomCommandInterrupted(result)) return;
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        setErrorText(error instanceof Error ? error.message : gt`Could not save instructions.`);
        return;
      }
      navigation.goBack();
    } finally {
      setSaving(false);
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
            disabled: saving || thread === null || !supported,
            loading: saving,
          }}
        />
      }
    >
      <View className="gap-3 pb-4">
        <AppText className="text-sm text-foreground-muted">
          {gt`Standing guidance for this thread. Both you and this thread's agent can update it.`}
        </AppText>
        {!supported ? (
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
          editable={!saving && thread !== null}
          className="min-h-40 rounded-lg border border-border bg-input px-3 py-2.5 text-sm text-foreground"
          style={{ textAlignVertical: "top" }}
        />
        {text.length > 2_000 ? (
          <AppText className="text-right font-mono text-xs tabular-nums text-foreground-muted">
            {text.length} / {THREAD_CUSTOM_INSTRUCTIONS_MAX_LENGTH}
          </AppText>
        ) : null}
        {initialText !== "" ? (
          <Button
            label={gt`Clear`}
            tone="text"
            disabled={saving || !supported}
            onPress={() => void save(null)}
          />
        ) : null}
      </View>
    </FitSheet>
  );
}
