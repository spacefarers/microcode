import {
  StackActions,
  useFocusEffect,
  useNavigation,
  useNavigationState,
} from "@react-navigation/native";
import { useCallback } from "react";
import { BackHandler, Keyboard, Platform } from "react-native";
import { returnToAndroidWorkspaceList } from "../../../lib/android-workspace-navigation";
import { useThreadListPopout } from "../../../fork/threadListPopout"; // microcode

export function useWorkspaceBackNavigation() {
  const navigation = useNavigation();
  const popout = useThreadListPopout(); // microcode
  const previousRoute = useNavigationState((state) => state.routes[state.index - 1]?.name);
  const routeName = useNavigationState((state) => state.routes[state.index]?.name);
  return () => {
    if (Platform.OS === "android") returnToAndroidWorkspaceList(navigation);
    // microcode: a compact thread's list is a popout, including over a side chat's parent.
    else if (popout.available && routeName === "Thread" && previousRoute === "Home") {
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
