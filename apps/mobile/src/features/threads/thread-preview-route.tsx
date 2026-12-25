import {
  createNavigatorFactory,
  NavigationContainer,
  NavigationIndependentTree,
  StackRouter,
  useNavigation,
  useNavigationBuilder,
  type NavigatorTypeBagBase,
  type ParamListBase,
  type RouteProp,
  type StackActionHelpers,
  type StackNavigationState,
  type StackRouterOptions,
  type StaticConfig,
  type TypedNavigator,
} from "@react-navigation/native";
import type {
  NativeStackNavigationEventMap,
  NativeStackNavigationOptions,
  NativeStackNavigatorProps,
  NativeStackTypeBag,
} from "@react-navigation/native-stack";
import type { ReactNode } from "react";
import { View } from "react-native"; // microcode: render the model picker in the inspector

import {
  ExistingThreadSettingsRouteScreen,
  type ExistingThreadSettingsRouteParams,
} from "./ThreadSettingsSheet"; // microcode

import { useMobileNavigationTheme } from "../../lib/useMobileNavigationTheme";
import { InspectorCloseContext } from "../layout/inspector-bar-store"; // microcode
import { WorkspaceSlotOptionsContext } from "../../native/v5-workspace-context"; // microcode

function ThreadPreviewNavigator({
  id,
  initialRouteName,
  UNSTABLE_routeNamesChangeBehavior,
  children,
  layout,
  screenListeners,
  screenOptions,
  screenLayout,
  UNSTABLE_router,
}: NativeStackNavigatorProps) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder<
    StackNavigationState<ParamListBase>,
    StackRouterOptions,
    StackActionHelpers<ParamListBase>,
    NativeStackNavigationOptions,
    NativeStackNavigationEventMap
  >(StackRouter, {
    id,
    initialRouteName,
    UNSTABLE_routeNamesChangeBehavior,
    children,
    layout,
    screenListeners,
    screenOptions,
    screenLayout,
    UNSTABLE_router,
  });
  // microcode: keep the preview mounted and its picker in the same pane and navigation tree.
  const route = state.routes[state.index];
  const picker = route?.name === "ThreadSettingsSheet" ? route : undefined;
  const thread = picker ? state.routes[state.index - 1] : route;
  return (
    <NavigationContent>
      <View className="flex-1">
        <View
          className="flex-1"
          pointerEvents={picker ? "none" : "auto"}
          accessibilityElementsHidden={picker !== undefined}
          importantForAccessibility={picker ? "no-hide-descendants" : "auto"}
        >
          {thread ? descriptors[thread.key]?.render() : null}
        </View>
        {picker ? (
          <View className="absolute inset-0 bg-screen">
            <InspectorCloseContext value={null}>
              <WorkspaceSlotOptionsContext value={null}>
                {descriptors[picker.key]?.render()}
              </WorkspaceSlotOptionsContext>
            </InspectorCloseContext>
          </View>
        ) : null}
      </View>
    </NavigationContent>
  );
}

type ThreadPreviewTypeBag<ParamList extends ParamListBase> = Omit<
  NativeStackTypeBag<ParamList, undefined>,
  "Navigator"
> & { Navigator: typeof ThreadPreviewNavigator };

function createThreadPreviewNavigator<
  const ParamList extends ParamListBase,
  const TypeBag extends NavigatorTypeBagBase = ThreadPreviewTypeBag<ParamList>,
  const Config extends StaticConfig<TypeBag> = StaticConfig<TypeBag>,
>(config?: Config): TypedNavigator<TypeBag, Config> {
  return createNavigatorFactory(ThreadPreviewNavigator)(config);
}

type ThreadPreviewParams = { readonly environmentId: string; readonly threadId: string };

const Preview = createThreadPreviewNavigator<{
  Thread: ThreadPreviewParams;
  ThreadSettingsSheet: ExistingThreadSettingsRouteParams; // microcode
}>();

/**
 * A `Thread` route of its own for a thread shown inside another screen. Thread state resolves the
 * thread from route params, so the preview needs its own params, and its `replace` must not swap
 * the host thread. Actions the preview stack can't handle go to the host.
 */
export function ThreadPreviewRoute(
  props: ThreadPreviewParams & {
    readonly children: (route: RouteProp<{ Thread: ThreadPreviewParams }, "Thread">) => ReactNode;
  },
) {
  const host = useNavigation();
  const theme = useMobileNavigationTheme();
  const { environmentId, threadId } = props;
  return (
    <NavigationIndependentTree>
      <NavigationContainer theme={theme} onUnhandledAction={host.dispatch}>
        <Preview.Navigator key={`${environmentId}:${threadId}`}>
          <Preview.Screen name="Thread" initialParams={{ environmentId, threadId }}>
            {(screen) => props.children(screen.route)}
          </Preview.Screen>
          {/* microcode: the picker must not blur the preview's host or present over its sheet. */}
          <Preview.Screen name="ThreadSettingsSheet">
            {({ route }) => <ExistingThreadSettingsRouteScreen route={route} inInspector />}
          </Preview.Screen>
        </Preview.Navigator>
      </NavigationContainer>
    </NavigationIndependentTree>
  );
}
