import { useGT } from "gt-react-native";
import { useEffect } from "react";
import { AccessibilityInfo, Platform, View } from "react-native";

import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { AppText } from "../components/ui/AppText";
import { GlassSurface } from "../components/ui/GlassSurface";

/** Gentle status above the composer while cached messages catch up with the server. */
export function ComposerSyncNotice() {
  const gt = useGT();
  const message = gt`Syncing messages…`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- announces the message to VoiceOver through AccessibilityInfo
  useEffect(() => {
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(message);
  }, [message]);

  return (
    <View pointerEvents="none" className="px-4 pb-2">
      <GlassSurface className="px-3.5 py-2.5">
        <View className="flex-row items-center gap-2.5">
          <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
          <AppText
            textRole="footnote"
            accessibilityLiveRegion="polite"
            className="min-w-0 flex-1 text-foreground-muted"
          >
            {message}
          </AppText>
        </View>
      </GlassSurface>
    </View>
  );
}
