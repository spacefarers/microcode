import { useIsFocused } from "@react-navigation/native"; // microcode
import { useMessages } from "gt-react-native";
import { use, useCallback, useSyncExternalStore } from "react"; // microcode
import { useAppActive } from "../lib/appState"; // microcode
import { msUntilRelativeTimeChange, relativeTime } from "../lib/time";
import {
  NativePrimaryColumnContext,
  NativeWorkspaceTabActivityContext,
} from "../native/v5-workspace-context"; // microcode
import { usePaneRole } from "./ui/Pane"; // microcode

const subscribeNever = () => () => undefined; // microcode

// The React Compiler caches inline relativeTime calls on the timestamp alone.
export function RelativeTime(props: { timestamp: string }) {
  const messages = useMessages();
  // microcode: pause per-row timers when backgrounded or hidden under another screen/tab
  const focused = useIsFocused();
  const inSidebar = usePaneRole() === "sidebar";
  const primaryColumn = use(NativePrimaryColumnContext);
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const appActive = useAppActive();
  const ticking =
    appActive && tabActive && (primaryColumn ? primaryColumn.presented : focused || inSidebar);
  const subscribe = useCallback(
    (onChange: () => void) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const schedule = () => {
        const delayMs = msUntilRelativeTimeChange(props.timestamp);
        if (delayMs === null) return;
        timer = setTimeout(() => {
          onChange();
          schedule();
        }, delayMs);
      };
      schedule();
      return () => clearTimeout(timer);
    },
    [props.timestamp],
  );
  const getSnapshot = () => relativeTime(props.timestamp, Date.now(), messages);
  return useSyncExternalStore(ticking ? subscribe : subscribeNever, getSnapshot, getSnapshot);
}
