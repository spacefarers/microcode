import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import { OverlayPortal } from "../components/ui/OverlayPortal";
import type { ReleaseChangelog } from "@t3tools/shared/fork/releaseChangelog";
import { whenProtectedDataAvailable } from "../lib/protectedData";

const STORAGE_KEY = "microcode.release-changelog.v1";

function readChangelog(): ReleaseChangelog {
  const value = Constants.expoConfig?.extra?.releaseChangelog as ReleaseChangelog | undefined;
  return (
    value ?? {
      id: "",
      version: Constants.expoConfig?.version ?? "",
      bullets: [],
      remaining: 0,
    }
  );
}

export function ReleaseChangelogNotice() {
  const gt = useGT();
  const changelog = readChangelog();
  const [open, setOpen] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens once after an update when storage says this release is unseen
  useEffect(() => {
    if (__DEV__ || !changelog.id || changelog.bullets.length === 0) return;
    let cancelled = false;
    void (async () => {
      let shouldOpen = false;
      try {
        await whenProtectedDataAvailable();
        const seen = await SecureStore.getItemAsync(STORAGE_KEY);
        shouldOpen = seen !== changelog.id;
      } catch {
        shouldOpen = true;
      }
      if (!cancelled && shouldOpen) setOpen(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [changelog.bullets.length, changelog.id]);

  const dismiss = () => {
    setOpen(false);
    void SecureStore.setItemAsync(STORAGE_KEY, changelog.id).catch(() => undefined);
  };

  if (!open) return null;
  return (
    <OverlayPortal>
      <View className="absolute inset-0 items-center justify-center bg-black/40 px-6">
        <View className="w-full max-w-sm rounded-2xl bg-screen px-5 py-5">
          <Text className="pb-3 text-lg font-t3-bold text-foreground">{gt`What's new`}</Text>
          {changelog.bullets.map((bullet) => (
            <View key={bullet} className="flex-row gap-2 pb-2">
              <Text className="text-foreground-muted">•</Text>
              <Text className="min-w-0 flex-1 text-base text-foreground">{bullet}</Text>
            </View>
          ))}
          {changelog.remaining > 0 ? (
            <Text className="pb-2 text-sm text-foreground-muted">
              {gt`${{ count: changelog.remaining }} more`}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            className="mt-2 items-center rounded-xl bg-primary py-2.5"
            onPress={dismiss}
          >
            <Text className="text-base font-t3-bold text-primary-foreground">
              {gt({ context: "button, closes the changelog" })`Got it`}
            </Text>
          </Pressable>
        </View>
      </View>
    </OverlayPortal>
  );
}
