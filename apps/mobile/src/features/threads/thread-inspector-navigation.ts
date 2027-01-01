import {
  StackActions,
  useNavigation,
  useRoute,
  type NavigationState,
} from "@react-navigation/native";
import { createContext, use } from "react";

import { resolveMobileSideThreadPresentation } from "@t3tools/client-runtime/side-thread";

import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";

export type ThreadInspectorMode = "route" | "git" | "files" | "agents" | "preview" | "file";

/** A workspace file shown beside the chat instead of pushing `ThreadFile`. */
export type ThreadFilePreview = {
  readonly environmentId: string;
  readonly threadId: string;
  readonly path: readonly string[];
  readonly line?: string;
  /** Opened from the files tree, so Back returns to that tree. */
  readonly returnToFiles?: boolean;
};

export type ThreadInspectorTarget = {
  /** "linkedThread" is a thread on a linked environment, read through `linked.viaEnvironmentId`. */
  readonly type: "thread" | "linkedThread" | "device" | "localPreview";
  readonly environmentId: string;
  readonly threadId: string;
  /** Opened from the Agents inspector pane, so the preview header offers a Back button to Agents. */
  readonly fromAgents?: boolean;
  readonly linked?: {
    readonly viaEnvironmentId: string;
    readonly label: string;
    readonly title?: string;
  };
  readonly deviceKey?: string;
  /** The environment's localhost page a "localPreview" shows. */
  readonly url?: string;
};

/**
 * microcode: a side chat lives in the inspector beside the host thread. Opening Agents as that
 * pane would drop the preview; present the Agents sheet over the split instead.
 */
export function threadAgentsOpenPlan(
  previewTarget: ThreadInspectorTarget | undefined,
): "overlay" | "pane" {
  return previewTarget === undefined ? "pane" : "overlay";
}

/**
 * microcode: Files and Git use the inspector column. Keep a side chat in route params so closing
 * the tool returns to the same split.
 */
export function threadInspectorKeepsPreview(
  previewTarget: ThreadInspectorTarget | undefined,
): boolean {
  return previewTarget !== undefined;
}

/** Split chat stays; the file belongs in the inspector. Compact and the file column still push. */
export function threadFileOpensInInspector(
  inspectorSupported: boolean,
  routeName: string | undefined,
): boolean {
  return inspectorSupported && (routeName === "Thread" || routeName === "ThreadFiles");
}

export function resolveThreadInspectorMode(input: {
  readonly filePreview: boolean;
  readonly chosen: ThreadInspectorMode | null;
  readonly preview: boolean;
  readonly routeInspector: boolean;
  readonly hasCwd: boolean;
}): ThreadInspectorMode | null {
  if (input.filePreview) return "file";
  if (input.chosen === "files" || input.chosen === "git" || input.chosen === "agents") {
    if (input.chosen === "files" && !input.hasCwd) return input.preview ? "preview" : null;
    return input.chosen;
  }
  if (input.preview) return "preview";
  return !input.routeInspector
    ? input.chosen === "route"
      ? null
      : input.chosen
    : input.chosen === null || input.chosen === "route"
      ? "route"
      : input.chosen;
}

export function threadInspectorTargetsEqual(
  left: ThreadInspectorTarget | undefined,
  right: ThreadInspectorTarget | undefined,
): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined) return false;
  return (
    left.type === right.type &&
    left.environmentId === right.environmentId &&
    left.threadId === right.threadId &&
    left.url === right.url &&
    left.deviceKey === right.deviceKey &&
    left.fromAgents === right.fromAgents &&
    left.linked?.viaEnvironmentId === right.linked?.viaEnvironmentId
  );
}

/** Opening a new inspector preview keeps the previous side chat so Close can restore it. */
export function threadInspectorOpenParams(
  current: {
    readonly inspector?: ThreadInspectorTarget;
    readonly heldInspector?: ThreadInspectorTarget;
  },
  next: ThreadInspectorTarget,
): {
  readonly inspector: ThreadInspectorTarget;
  readonly heldInspector?: ThreadInspectorTarget;
  readonly filePreview: undefined;
} {
  const heldInspector = threadInspectorTargetsEqual(current.inspector, next)
    ? current.heldInspector
    : (current.heldInspector ?? current.inspector);
  return {
    inspector: next,
    filePreview: undefined,
    ...(heldInspector === undefined ? {} : { heldInspector }),
  };
}

export function threadInspectorCloseParams(heldInspector: ThreadInspectorTarget | undefined): {
  readonly inspector?: ThreadInspectorTarget;
  readonly heldInspector: undefined;
} {
  return heldInspector === undefined
    ? { heldInspector: undefined }
    : { inspector: heldInspector, heldInspector: undefined };
}

export const ThreadInspectorNavigationContext = createContext<
  ((target: ThreadInspectorTarget) => void) | null
>(null);

export function useOpenThreadInspector() {
  const navigation = useNavigation();
  const { fileInspector } = useWorkspacePaneState();
  const openInInspector = use(ThreadInspectorNavigationContext);
  return (
    source: { readonly environmentId: string; readonly threadId: string },
    target: ThreadInspectorTarget,
  ) => {
    const presentation = resolveMobileSideThreadPresentation({
      inspectorAvailable: fileInspector.supported,
    });
    if (presentation === "full-screen") return false;
    if (openInInspector) openInInspector(target);
    else {
      const state = navigation.getState();
      if (!isNearestThreadRoute(state, source)) return false;
      const current = nearestThreadParams(state);
      navigation.dispatch(
        StackActions.popTo(
          "Thread",
          { ...source, ...threadInspectorOpenParams(current, target) },
          { merge: true },
        ),
      );
    }
    return true;
  };
}

/** Opens a workspace file: beside the chat on a split Thread, otherwise as `ThreadFile`. */
export function useOpenThreadFile() {
  const navigation = useNavigation();
  const route = useRoute();
  const { fileInspector } = useWorkspacePaneState();
  const { showInspector } = useAdaptiveWorkspaceLayout();
  return (file: {
    readonly environmentId: string;
    readonly threadId: string;
    readonly path: readonly string[] | string[];
    readonly line?: string;
    readonly returnToFiles?: boolean;
  }) => {
    const path = [...file.path];
    const page = {
      environmentId: file.environmentId,
      threadId: file.threadId,
      path,
      ...(file.line === undefined ? {} : { line: file.line }),
    };
    if (threadFileOpensInInspector(fileInspector.supported, route.name)) {
      navigation.setParams({
        filePreview: {
          environmentId: file.environmentId,
          threadId: file.threadId,
          path,
          ...(file.line === undefined ? {} : { line: file.line }),
          ...(file.returnToFiles ? { returnToFiles: true } : {}),
        } satisfies ThreadFilePreview,
      });
      showInspector();
      return;
    }
    navigation.navigate("ThreadFile", page);
  };
}

/** Return to the chat under the file stack, whether it opened the file directly or in its inspector. */
export function fileReturnToThread(
  state: NavigationState | undefined,
  thread: { readonly environmentId: string; readonly threadId: string },
) {
  if (state) {
    let index = state.index;
    while (state.routes[index]?.name === "ThreadFile") index--;
    const host = state.routes[index];
    if (host?.name === "Thread" && index < state.index) {
      const { inspector } = (host.params ?? {}) as { inspector?: ThreadInspectorTarget };
      const revealInspector = inspector?.type === "thread" && matchesThread(inspector, thread);
      if (revealInspector || matchesThread(host.params, thread)) {
        // The file screen's text-selection guard swallows POP but re-dispatches POP_TO.
        return {
          action: StackActions.popTo("Thread", undefined, { merge: true }),
          revealInspector,
        };
      }
    }
  }
  return { action: StackActions.replace("Thread", thread), revealInspector: false };
}

/** Closes the screens above `thread`, or opens it when the nearest thread route is another one. */
export function useReturnToThread() {
  const navigation = useNavigation();
  return (thread: { readonly environmentId: string; readonly threadId: string }) =>
    navigation.dispatch(
      isNearestThreadRoute(navigation.getState(), thread)
        ? StackActions.popTo("Thread", thread, { merge: true })
        : StackActions.replace("Thread", thread),
    );
}

/** Goes back to `thread` when it is the nearest thread route, so it is not stacked twice. */
export function useOpenThread() {
  const navigation = useNavigation();
  return (thread: { readonly environmentId: string; readonly threadId: string }) =>
    navigation.dispatch(
      isNearestThreadRoute(navigation.getState(), thread)
        ? StackActions.popTo("Thread", thread, { merge: true })
        : StackActions.push("Thread", thread),
    );
}

function nearestThreadParams(
  state:
    | { readonly routes: ReadonlyArray<{ readonly name: string; readonly params?: object }> }
    | undefined,
): {
  readonly inspector?: ThreadInspectorTarget;
  readonly heldInspector?: ThreadInspectorTarget;
} {
  const params = state?.routes.findLast((route) => route.name === "Thread")?.params as
    | {
        readonly inspector?: ThreadInspectorTarget;
        readonly heldInspector?: ThreadInspectorTarget;
      }
    | undefined;
  return params ?? {};
}

// `Thread` has no `getId`, so `popTo("Thread")` lands on the nearest one whatever thread it shows.
function isNearestThreadRoute(
  state:
    | { readonly routes: ReadonlyArray<{ readonly name: string; readonly params?: object }> }
    | undefined,
  thread: { readonly environmentId: string; readonly threadId: string },
) {
  const params = state?.routes.findLast((route) => route.name === "Thread")?.params;
  return matchesThread(params, thread);
}

function matchesThread(
  params: object | undefined,
  thread: { readonly environmentId: string; readonly threadId: string },
) {
  return (
    params !== undefined &&
    "environmentId" in params &&
    params.environmentId === thread.environmentId &&
    "threadId" in params &&
    params.threadId === thread.threadId
  );
}
