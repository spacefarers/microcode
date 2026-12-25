import { currentAppState, onAppStateChange } from "../platform/deviceSignals.ts";
import { createForegroundTimers } from "./foregroundTimers.ts";

export const startForegroundInterval = createForegroundTimers({
  currentState: currentAppState,
  onChange: onAppStateChange,
}).startForegroundInterval;
