import {
  formatCompactRelativeTime,
  formatRelativeTimeSentence,
  msUntilRelativeTimeChange,
  type RelativeTimeSentence,
} from "@t3tools/client-runtime/relative-time";
import { useIsFocused } from "@react-navigation/native"; // microcode
import { useMessages } from "gt-react-native";
import { use, useCallback, useSyncExternalStore } from "react"; // microcode
import { useAppActive } from "../lib/appState"; // microcode
import {
  NativePrimaryColumnContext,
  NativeWorkspaceTabActivityContext,
} from "../native/v5-workspace-context"; // microcode
import { usePaneRole } from "./ui/Pane"; // microcode

const subscribeNever = () => () => undefined; // microcode

// `sentence` wraps the time in one translated message ("asked 5m ago"); otherwise a compact
// "5m". A component because the React Compiler caches inline calls on the timestamp alone.
export function RelativeTime(props: { timestamp: string; sentence?: RelativeTimeSentence }) {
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
  const getSnapshot = () =>
    props.sentence
      ? formatRelativeTimeSentence(props.timestamp, props.sentence, messages)
      : formatCompactRelativeTime(props.timestamp, messages);
  return useSyncExternalStore(ticking ? subscribe : subscribeNever, getSnapshot, getSnapshot);
}
