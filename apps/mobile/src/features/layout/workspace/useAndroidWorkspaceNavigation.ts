import { StackActions, useFocusEffect, useNavigation } from "@react-navigation/native";
import { useCallback } from "react";
import { BackHandler, Keyboard, Platform } from "react-native";
import { returnToAndroidWorkspaceList } from "../../../lib/android-workspace-navigation";
import { useThreadListPopout } from "../../../fork/threadListPopout"; // microcode

export function useWorkspaceBackNavigation() {
  const navigation = useNavigation();
  const popout = useThreadListPopout(); // microcode
  return () => {
    if (Platform.OS === "android") return returnToAndroidWorkspaceList(navigation);
    const state = navigation.getState();
    // microcode: a compact thread's list is a popout. A side chat still returns to its parent.
    if (
      popout.available &&
      state?.routes[state.index]?.name === "Thread" &&
      state.routes[state.index - 1]?.name === "Home"
    ) {
      popout.openPopout();
    } else if (navigation.canGoBack()) navigation.goBack();
    else navigation.dispatch(StackActions.replace("Home"));
  };
}

export function useAndroidWorkspaceBack() {
  const goBack = useWorkspaceBackNavigation();
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "android") return;
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        if (Keyboard.isVisible()) Keyboard.dismiss();
        else goBack();
        return true;
      });
      return () => subscription.remove();
    }, [goBack]),
  );
  return goBack;
}
