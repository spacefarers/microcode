// microcode: the header's call action, and the bar that stays up while a call runs.
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
  ThreadId,
} from "@t3tools/contracts";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react-native";
import { getDefaultHeaderHeight } from "@react-navigation/elements";
import { Platform, Pressable, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";

import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { AppText as Text } from "../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import { useSelectWorkspaceDetail } from "../features/layout/workspace/useSelectWorkspaceDetail";
import { useSelectWorkspaceTab } from "../features/layout/workspace/useSelectWorkspaceTab";
import { openSettings } from "../features/settings/settings-navigation";
import { rootNavigationRef } from "../lib/rootNavigation";
import { cn } from "../lib/cn";
import { usePreparedConnection, useEnvironmentScope } from "../state/session";
import { useVoiceCall, useVoiceCallBusy, voiceCall } from "./voiceCallSession";

export function useVoiceCallMenuItem(environmentId: EnvironmentId): AppBarMenuItem | null {
  const gt = useGT();
  const busy = useVoiceCallBusy();
  const selectDetail = useSelectWorkspaceDetail();
  const selectTab = useSelectWorkspaceTab();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  if (!canRead || !canOperate || !prepared?.descriptor?.capabilities.voiceCalls) return null;
  const start = () =>
    void voiceCall.start({
      environmentId,
      currentThread: () => {
        const route = rootNavigationRef.getCurrentRoute();
        const params = route?.name === "Thread" ? route.params : undefined;
        return params?.environmentId === environmentId && typeof params.threadId === "string"
          ? ThreadId.make(params.threadId)
          : null;
      },
      openThread: (threadId) =>
        selectDetail({
          name: "Thread",
          params: { environmentId, threadId },
        }),
      switchView: (view) => {
        if (view === "voiceSettings") return openSettings(rootNavigationRef, "SettingsVoice");
        if (view === "scheduledTasks")
          return openSettings(rootNavigationRef, "SettingsScheduledTasks");
        selectTab(view);
      },
    });
  return {
    id: "voice-call",
    title: busy ? gt`A call is in progress` : gt`Start a voice call`,
    icon: "phone",
    disabled: busy,
    onPress: start,
  };
}

export function VoiceCallBar() {
  const { phase, failure } = useVoiceCall();
  if (phase === "idle" && !failure) return null;
  const bar = <ActiveVoiceCallBar />;
  return Platform.OS === "ios" ? <FullWindowOverlay>{bar}</FullWindowOverlay> : bar;
}

function CallAction(props: {
  readonly label: string;
  readonly icon: AppSymbolName;
  readonly danger?: boolean;
  readonly selected?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={props.label}
      accessibilityRole="button"
      accessibilityState={{ selected: props.selected }}
      className={cn(
        "size-[44px] items-center justify-center rounded-full active:opacity-70",
        props.danger ? "bg-danger" : "bg-subtle-strong",
      )}
      onPress={props.onPress}
    >
      <SymbolView
        name={props.icon}
        size={18}
        tintColorClassName={props.danger ? "accent-danger-foreground" : "accent-icon"}
        type="monochrome"
      />
    </Pressable>
  );
}

function ActiveVoiceCallBar() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const headerHeight = getDefaultHeaderHeight(useWindowDimensions(), false, insets.top);
  const { phase, muted, caption, failure } = useVoiceCall();
  const problem = failure ? errorDisplayMessage(failure, m) : null;
  const status =
    problem ??
    (phase === "connecting"
      ? gt`Calling…`
      : phase === "ending"
        ? gt`Ending call…`
        : (caption?.text ?? gt`Listening`));
  return (
    <View pointerEvents="box-none" className="absolute inset-0">
      <View
        className="absolute inset-x-3 flex-row items-center gap-2 rounded-3xl border border-border bg-card p-2 pl-4 shadow-md shadow-black/10"
        style={{ top: headerHeight + 8 }}
      >
        {phase === "connecting" || phase === "ending" ? (
          <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
        ) : null}
        <View className="min-w-0 flex-1">
          {/* The newest words matter most, so a long caption is cut at its start. */}
          <View className="max-h-10 justify-end overflow-hidden">
            <Text
              accessibilityRole={problem ? "alert" : undefined}
              className={cn(
                "text-sm",
                problem
                  ? "text-danger-foreground"
                  : caption?.speaker === "user"
                    ? "text-foreground-muted"
                    : "text-foreground",
              )}
            >
              {status}
            </Text>
          </View>
        </View>
        {failure ? (
          <CallAction label={gt`Dismiss`} icon="xmark" onPress={() => voiceCall.dismissFailure()} />
        ) : (
          <>
            <CallAction
              label={muted ? gt`Unmute microphone` : gt`Mute microphone`}
              icon={muted ? "mic.slash" : "mic"}
              selected={muted}
              onPress={() => voiceCall.setMuted(!muted)}
            />
            <CallAction
              danger
              label={gt`End call`}
              icon="phone.down.fill"
              onPress={() => voiceCall.hangUp()}
            />
          </>
        )}
      </View>
    </View>
  );
}
