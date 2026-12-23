import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { createThreadListRefreshCommand } from "@t3tools/client-runtime/state/thread-list-refresh";
import { useMemo, useState } from "react";

import { connectionAtomRuntime } from "../connection/runtime.ts";
import { environmentCatalog } from "../state/environments.ts";
import { appAtomRegistry } from "../state/registry.ts";
import { serverEnvironment } from "../state/server.ts";

const refreshThreadLists = createThreadListRefreshCommand(connectionAtomRuntime, {
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  serverConfigValueAtom: serverEnvironment.configValueAtom,
});

/** Pull to refresh for the thread list, as in the React Native app. */
export function useThreadListRefreshControl() {
  const [refreshing, setRefreshing] = useState(false);
  return useMemo(
    () => ({
      refreshing,
      onRefresh: () => {
        setRefreshing(true);
        void runAtomCommand(appAtomRegistry, refreshThreadLists, undefined).finally(() =>
          setRefreshing(false),
        );
      },
    }),
    [refreshing],
  );
}
