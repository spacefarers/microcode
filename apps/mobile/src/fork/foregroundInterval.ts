import { AppState } from "react-native";

import { createForegroundTimers } from "./foregroundTimers";

const nativeTimers = createForegroundTimers({
  currentState: () => AppState.currentState ?? "unknown",
  onChange: (listener) => {
    const subscription = AppState.addEventListener("change", listener);
    return () => subscription.remove();
  },
});

export const startForegroundInterval = nativeTimers.startForegroundInterval;
export const startForegroundTimeout = nativeTimers.startForegroundTimeout;
