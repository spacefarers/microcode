import { createThreadListRefreshCommand } from "@t3tools/client-runtime/state/thread-list-refresh";
import { useState, type ReactNode } from "react";
import { Platform, View, type RefreshControlProps, type ViewStyle } from "react-native";

import { RefreshControl } from "../components/ui/RefreshControl";
import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";

const refreshThreadLists = createThreadListRefreshCommand(connectionAtomRuntime, {
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  serverConfigValueAtom: serverEnvironment.configValueAtom,
});

/** Pull to refresh for the bots and threads. Holds its own state, so a pull redraws no rows. */
function ThreadListRefreshControl(props: Partial<RefreshControlProps>) {
  const refresh = useAtomCommand(refreshThreadLists, "thread list refresh");
  const [refreshing, setRefreshing] = useState(false);
  return (
    <RefreshControl
      {...props}
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void refresh().finally(() => setRefreshing(false));
      }}
    />
  );
}

/**
 * A thread list's `refreshControl`. iOS only: on Android the wrapper would replace the scroll view
 * as the view that row swipes run alongside.
 */
export function threadListRefreshControl(progressViewOffset?: number) {
  return Platform.OS === "ios" ? (
    <ThreadListRefreshControl progressViewOffset={progressViewOffset} />
  ) : undefined;
}

/** The area of an empty thread list, which on iOS scrolls so that it can be pulled too. */
export function RefreshableEmptyList(props: {
  readonly className: string;
  readonly topInset: number;
  readonly style: ViewStyle;
  readonly children: ReactNode;
}) {
  if (Platform.OS !== "ios") {
    return (
      <View className={props.className} style={props.style}>
        {props.children}
      </View>
    );
  }
  return (
    <NativeScrollView
      className="flex-1"
      contentInsetAdjustmentBehavior="never"
      alwaysBounceVertical
      showsVerticalScrollIndicator={false}
      refreshControl={threadListRefreshControl(props.topInset)}
      contentContainerClassName={props.className}
      contentContainerStyle={[{ flexGrow: 1 }, props.style]}
    >
      {props.children}
    </NativeScrollView>
  );
}
