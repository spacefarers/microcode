import {
  NavigationContext,
  NavigationRouteContext,
  type ParamListBase,
  type RouteProp,
} from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useGT } from "gt-react-native";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  Keyboard,
  Pressable,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";

import { AppText as Text } from "../components/ui/AppText";
import { PaneContext } from "../components/ui/Pane";
import { ThreadListPopoutVisibleContext } from "../features/home/home-route-visibility";
import { WORKSPACE_PANE_TIMING } from "../features/layout/workspace-pane-animation";
import { WorkspaceRootScreen } from "../features/layout/workspace/WorkspaceRootScreen";
import { WorkspaceTabDock } from "../features/layout/workspace/WorkspaceTabDock";
import {
  useWorkspaceTabControls,
  useWorkspaceTabs,
} from "../features/layout/workspace/WorkspaceTabsContext";

const EDGE_WIDTH = 28;
const OPEN_PROGRESS = 0.45;
const OPEN_VELOCITY = 650;

type HomeNavigation = NativeStackNavigationProp<ParamListBase>;
type HomeRoute = RouteProp<ParamListBase, string>;

type ThreadListPopoutControls = {
  readonly available: boolean;
  readonly open: boolean;
  readonly openPopout: () => void;
  readonly closePopout: () => void;
};

const ThreadListPopoutContext = createContext<ThreadListPopoutControls>({
  available: false,
  open: false,
  openPopout: () => {},
  closePopout: () => {},
});

export function useThreadListPopout() {
  return use(ThreadListPopoutContext);
}

export function threadListPopoutWidth(viewportWidth: number) {
  return Math.min(Math.round(viewportWidth * 0.88), 390);
}

export function threadListPopoutShouldOpen(progress: number, velocityX: number) {
  "worklet";
  if (velocityX <= -OPEN_VELOCITY) return false;
  if (velocityX >= OPEN_VELOCITY) return true;
  return progress >= OPEN_PROGRESS;
}

export function ThreadListPopoutProvider(props: {
  readonly available: boolean;
  readonly routeKey: string | undefined;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (!props.available && open) setOpen(false);
  const [seenRouteKey, setSeenRouteKey] = useState(props.routeKey);
  if (seenRouteKey !== props.routeKey) {
    setSeenRouteKey(props.routeKey);
    if (open) setOpen(false);
  }
  const value = useMemo<ThreadListPopoutControls>(
    () => ({
      available: props.available,
      open,
      openPopout: () => {
        if (!props.available) return;
        Keyboard.dismiss();
        setOpen(true);
      },
      closePopout: () => {
        if (open) Keyboard.dismiss();
        setOpen(false);
      },
    }),
    [open, props.available],
  );
  return <ThreadListPopoutContext value={value}>{props.children}</ThreadListPopoutContext>;
}

function PopoutHeader() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const workspace = useWorkspaceTabs();
  const controls = useWorkspaceTabControls();
  const query = workspace?.state.tabs.threads.query ?? "";
  return (
    <View
      className="border-b border-border bg-screen px-4 pb-3"
      style={{ paddingTop: insets.top + 8 }}
    >
      <Text className="pb-2 text-lg font-t3-bold text-foreground">{gt`Threads`}</Text>
      <TextInput
        accessibilityLabel={gt`Search threads`}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={gt`Search`}
        placeholderTextColorClassName="accent-foreground-muted"
        value={query}
        onFocus={() => controls?.dispatch({ type: "search", tab: "threads" })}
        onChangeText={(next) => {
          controls?.dispatch({ type: "search", tab: "threads" });
          controls?.dispatch({ type: "query", query: next, tab: "threads" });
        }}
        className="rounded-xl bg-grouped-card px-3 py-2 text-base text-foreground"
      />
    </View>
  );
}

export function ThreadListPopout(props: {
  readonly children: ReactNode;
  readonly navigation: HomeNavigation;
  readonly route: HomeRoute;
}) {
  const gt = useGT();
  const popout = useThreadListPopout();
  const { width: viewportWidth } = useWindowDimensions();
  const width = threadListPopoutWidth(viewportWidth);
  const progress = useSharedValue(0);
  const [interacting, setInteracting] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates the popout toward the open or closed rest position
  useEffect(() => {
    progress.set(popout.available ? withTiming(popout.open ? 1 : 0, WORKSPACE_PANE_TIMING) : 0);
  }, [popout.available, popout.open, progress]);

  const settle = useCallback(
    (shouldOpen: boolean) => {
      setInteracting(false);
      if (shouldOpen) popout.openPopout();
      else popout.closePopout();
    },
    [popout],
  );

  const makePan = useCallback(
    (fromOpen: boolean) =>
      Gesture.Pan()
        .enabled(popout.available && popout.open === fromOpen)
        .hitSlop(fromOpen ? 0 : { left: 0, width: EDGE_WIDTH })
        .activeOffsetX(fromOpen ? -10 : 8)
        .failOffsetY([-18, 18])
        .onStart(() => {
          runOnJS(setInteracting)(true);
        })
        .onUpdate((event) => {
          const start = fromOpen ? 1 : 0;
          progress.set(Math.min(1, Math.max(0, start + event.translationX / width)));
        })
        .onEnd((event, success) => {
          const shouldOpen = success
            ? threadListPopoutShouldOpen(progress.get(), event.velocityX)
            : fromOpen;
          progress.set(withTiming(shouldOpen ? 1 : 0, WORKSPACE_PANE_TIMING));
          if (success) runOnJS(settle)(shouldOpen);
          else runOnJS(setInteracting)(false);
        }),
    [popout, progress, settle, width],
  );

  const openPan = useMemo(() => makePan(false), [makePan]);
  const closePan = useMemo(() => makePan(true), [makePan]);

  const panelStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (progress.get() - 1) * width }],
  }));
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: progress.get() * 0.32,
  }));

  const showing = popout.open || interacting;
  return (
    <>
      {/* A sibling edge strip would intercept Back taps and disappear during the drag. */}
      <GestureDetector gesture={openPan}>
        <View collapsable={false} className="flex-1">
          {props.children}
        </View>
      </GestureDetector>
      {popout.available ? (
        <FullWindowOverlay unstable_accessibilityContainerViewIsModal={showing}>
          <GestureHandlerRootView
            pointerEvents={showing ? "box-none" : "none"}
            accessibilityElementsHidden={!showing}
            style={StyleSheet.absoluteFill}
          >
            <Animated.View
              pointerEvents={showing ? "auto" : "none"}
              style={[StyleSheet.absoluteFill, scrimStyle]}
            >
              <Pressable
                accessibilityLabel={gt`Hide thread list`}
                className="flex-1 bg-black"
                onPress={popout.closePopout}
              />
            </Animated.View>
            <GestureDetector gesture={closePan}>
              <Animated.View
                pointerEvents={showing ? "auto" : "none"}
                className="absolute bottom-0 top-0 overflow-hidden bg-screen"
                style={[
                  {
                    width,
                    borderTopRightRadius: 20,
                    borderBottomRightRadius: 20,
                    shadowColor: "#000",
                    shadowOpacity: 0.18,
                    shadowRadius: 18,
                    shadowOffset: { width: 6, height: 0 },
                  },
                  panelStyle,
                ]}
              >
                <ThreadListPopoutVisibleContext value={showing}>
                  <PaneContext value={null}>
                    <NavigationContext value={props.navigation}>
                      <NavigationRouteContext value={props.route}>
                        <View className="flex-1">
                          <PopoutHeader />
                          <View className="min-h-0 flex-1">
                            <WorkspaceRootScreen />
                          </View>
                          <WorkspaceTabDock placement="column" />
                        </View>
                      </NavigationRouteContext>
                    </NavigationContext>
                  </PaneContext>
                </ThreadListPopoutVisibleContext>
              </Animated.View>
            </GestureDetector>
          </GestureHandlerRootView>
        </FullWindowOverlay>
      ) : null}
    </>
  );
}
