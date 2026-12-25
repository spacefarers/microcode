import type { NavigationState } from "@react-navigation/native";

/** A delayed press from an outgoing picker must not pop the newly focused route. */
export function threadSettingsDismissAction(
  state: Pick<NavigationState, "key" | "routes" | "index">,
  routeKey: string,
) {
  if (state.index === 0 || state.routes[state.index]?.key !== routeKey) return null;
  return { type: "GO_BACK" as const, source: routeKey, target: state.key };
}
