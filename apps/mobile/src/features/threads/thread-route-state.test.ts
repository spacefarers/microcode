import * as NodeModule from "node:module";
import { describe, expect, it } from "vite-plus/test";
import { threadSettingsDismissAction } from "../../fork/thread-settings-navigation"; // microcode
import {
  draftRouteIdentity,
  isDraftThreadRoute,
  submittedThreadParams,
} from "./thread-route-state";

const requireNavigation = NodeModule.createRequire(
  NodeModule.createRequire(import.meta.url).resolve("@react-navigation/native/package.json"),
);
const { StackRouter, CommonActions, StackActions } = requireNavigation(
  "@react-navigation/routers",
) as {
  StackRouter: typeof import("@react-navigation/native").StackRouter;
  CommonActions: typeof import("@react-navigation/native").CommonActions;
  StackActions: typeof import("@react-navigation/native").StackActions;
};

// microcode: only the current picker may pop, in the workspace stack or the inspector stack.
it.each(["sidebar", "stacked side chat", "inspector"])(
  "keeps the %s chat selected across repeated picker dismissals",
  (presentation) => {
    const router = StackRouter({
      initialRouteName: presentation === "inspector" ? "Thread" : "Home",
    });
    const options = {
      routeNames: ["Home", "Thread", "ThreadSettingsSheet"],
      routeParamList: {},
      routeGetIdList: {},
    };
    let state = router.getInitialState(options);
    const dispatch = (action: Parameters<typeof router.getStateForAction>[1]) => {
      const next = router.getStateForAction(state, action, options);
      if (!next || next.stale !== false) throw new Error("Expected a stack transition");
      state = next;
    };
    if (presentation === "stacked side chat") {
      dispatch(StackActions.push("Thread", { environmentId: "env", threadId: "main" }));
    }
    const side = { environmentId: "env", threadId: "side" };
    dispatch(
      presentation === "inspector"
        ? CommonActions.setParams(side)
        : StackActions.push("Thread", side),
    );
    const chatRoutes = state.routes;
    const openPicker = () => {
      dispatch(StackActions.push("ThreadSettingsSheet", { ...side, draftKey: "side-draft" }));
      expect(state.routes[state.index]?.params).toEqual({ ...side, draftKey: "side-draft" });
      expect(state.routes.slice(0, -1)).toEqual(chatRoutes);
      return state.routes[state.index]!.key;
    };
    const dismiss = (picker: string) => {
      const action = threadSettingsDismissAction(state, picker);
      expect(action).not.toBeNull();
      dispatch(action!);
      expect(state.routes).toEqual(chatRoutes);
    };

    const first = openPicker();
    dismiss(first);
    expect(threadSettingsDismissAction(state, first)).toBeNull();
    const second = openPicker();
    expect(threadSettingsDismissAction(state, first)).toBeNull();
    dismiss(second);
  },
);

describe("draft thread handoff", () => {
  it("submits in the existing route and stops suppressing the live thread selection", () => {
    const router = StackRouter({});
    const options = { routeNames: ["Home", "Thread"], routeParamList: {}, routeGetIdList: {} };
    const initial = router.getInitialState(options);
    const draft = router.getStateForAction(
      initial,
      CommonActions.navigate("Thread", { draft: { projectId: "project" } }),
      options,
    )!;
    if (!draft || draft.stale !== false) throw new Error("Draft route was not initialized");
    expect(isDraftThreadRoute(draft.routes.at(-1))).toBe(true);
    const submitted = router.getStateForAction(
      draft,
      CommonActions.setParams(submittedThreadParams("environment", "thread")),
      options,
    )!;
    expect(submitted.routes.map((route) => route.key)).toEqual(
      draft.routes.map((route) => route.key),
    );
    expect(submitted.index).toBe(draft.index);
    expect(submitted.routes.at(-1)?.params).toEqual({
      draft: undefined,
      environmentId: "environment",
      threadId: "thread",
    });
    expect(isDraftThreadRoute(submitted.routes.at(-1))).toBe(false);
  });
});

describe("draft route identity", () => {
  it("changes when a reused Thread route selects another draft or starts a new one", () => {
    const draft = { environmentId: "env", projectId: "project", draftId: "a" };
    expect(draftRouteIdentity(draft)).not.toBe(draftRouteIdentity({ ...draft, draftId: "b" }));
    expect(draftRouteIdentity(draft)).not.toBe(
      draftRouteIdentity({ ...draft, draftId: undefined }),
    );
    expect(draftRouteIdentity(draft)).not.toBe(
      draftRouteIdentity({ ...draft, projectId: "other" }),
    );
    expect(draftRouteIdentity(draft)).not.toBe(
      draftRouteIdentity({ ...draft, incomingShareId: "share" }),
    );
  });
});

it("starts a fresh controller for repeated new-task requests in the same project", () => {
  const project = { environmentId: "env", projectId: "project" };
  expect(draftRouteIdentity({ ...project, requestId: "first" })).not.toBe(
    draftRouteIdentity({ ...project, requestId: "second" }),
  );
});
